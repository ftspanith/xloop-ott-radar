import { config } from '../config.js';
import { getDatabase } from '../db.js';
import { canonicalKey } from '../utils/normalize.js';
import { tmdb } from '../sources/tmdb.js';
import { watchmode } from '../sources/watchmode.js';
import { recordChange } from './change-service.js';
import { notifyRealtime } from './notifications.js';

function titleText(item) {
  return item.title || item.name || item.original_title || item.original_name || 'Untitled';
}

function yearFrom(item) {
  const date = item.release_date || item.first_air_date;
  return date && /^\d{4}/.test(date) ? Number(date.slice(0, 4)) : (Number(item.year) || null);
}

export function tmdbOffers(providerResult) {
  const rows = [];
  for (const [region, data] of Object.entries(providerResult?.results || {})) {
    for (const offerType of ['flatrate', 'free', 'ads', 'rent', 'buy']) {
      for (const provider of data?.[offerType] || []) {
        rows.push({
          region,
          platform: provider.provider_name,
          platform_id: String(provider.provider_id),
          offer_type: offerType,
          logo_path: provider.logo_path || null,
          display_priority: provider.display_priority ?? null,
          availability_url: data.link || null,
          provider_url: null,
        });
      }
    }
  }
  return rows;
}

async function runPool(items, concurrency, worker) {
  if (!Array.isArray(items) || !items.length) return;
  let index = 0;
  const count = Math.max(1, Math.min(Number(concurrency) || 1, items.length));
  await Promise.all(
    Array.from({ length: count }, async () => {
      while (index < items.length) {
        const current = items[index++];
        await worker(current);
      }
    }),
  );
}

async function saveTitle({ item, mediaType, source = 'tmdb', externalId = null, dbOverride = null }) {
  const db = dbOverride || getDatabase();
  const title = titleText(item);
  const year = yearFrom(item);
  const canonical = canonicalKey({ title, year, mediaType });
  const tmdbId = Number(item.tmdb_id || (source === 'tmdb' ? item.id : 0) || 0) || null;
  const doc = {
    title,
    canonical_key: canonical,
    year,
    media_type: mediaType,
    tmdb_id: tmdbId,
    original_title: item.original_title || item.original_name || item.title || item.name || title,
    imdb_id: item.imdb_id || item.external_ids?.imdb_id || null,
    tvdb_id: item.external_ids?.tvdb_id || null,
    watchmode_id: source === 'watchmode' ? (externalId || item.id || null) : (item.watchmode_id || null),
    overview: item.overview || item.plot_overview || '',
    poster_path: item.poster_path || null,
    poster_url: item.poster_path ? `https://image.tmdb.org/t/p/w500${item.poster_path}` : (item.poster_url || null),
    original_language: item.original_language || item.language || null,
    release_date: item.release_date || item.first_air_date || null,
    updated_at: new Date(),
  };
  const sourceTitleId = tmdbId ? `${mediaType}:${tmdbId}` : `${source}:${externalId || item.id || canonical}`;
  await db.collection('titles').updateOne(
    { canonical_key: canonical },
    { $set: { ...doc, [`sources.${source}`]: true }, $setOnInsert: { created_at: new Date(), source_baselines: {} } },
    { upsert: true },
  );
  return { ...doc, title_id: sourceTitleId };
}

export async function reconcileOffers(title, offers, { source, notify = null, dbOverride = null, recordChangeFn = recordChange } = {}) {
  const db = dbOverride || getDatabase();
  const titleId = title.title_id;
  const availabilityCol = db.collection('availability');

  // Load all snapshots for this title+source in 1 single query (instead of N findOne roundtrips).
  const allRows = await availabilityCol.find({ title_id: titleId, source }).toArray();
  const allByKey = new Map(allRows.map((item) => [item.snapshot_key, item]));
  const existingCurrentByKey = new Map(allRows.filter((item) => item.is_current === true).map((item) => [item.snapshot_key, item]));
  const incomingByKey = new Map();

  for (const offer of offers) {
    const snapshotKey = [source, titleId, offer.region, offer.platform_id, offer.offer_type].join('|');
    incomingByKey.set(snapshotKey, { ...offer, snapshot_key: snapshotKey });
  }

  const dbTitle = await db.collection('titles').findOne({ canonical_key: title.canonical_key });
  const hasBaseline = dbTitle?.source_baselines?.[source] === true;
  const now = new Date();
  const bulkOps = [];
  const pendingChanges = [];

  for (const [snapshotKey, offer] of incomingByKey) {
    const previous = existingCurrentByKey.get(snapshotKey);
    const historical = previous ? null : allByKey.get(snapshotKey);
    const withdrawnFromSameType = hasBaseline
      ? [...existingCurrentByKey.values()].find((row) =>
        !incomingByKey.has(row.snapshot_key) && row.region === offer.region
        && row.offer_type === offer.offer_type && row.platform_id !== offer.platform_id)
      : null;

    bulkOps.push({
      updateOne: {
        filter: { snapshot_key: snapshotKey },
        update: {
          $set: {
            ...offer,
            title_id: titleId,
            canonical_key: title.canonical_key,
            title: title.title,
            media_type: title.media_type,
            source,
            is_current: true,
            checked_at: now,
            last_seen_at: now,
          },
          $setOnInsert: { first_seen_at: now },
        },
        upsert: true,
      },
    });

    if (hasBaseline && !previous) {
      const changeType = historical?.is_current === false
        ? 'catalogue_return'
        : withdrawnFromSameType ? 'platform_transfer' : 'catalogue_addition';
      pendingChanges.push({
        change_type: changeType,
        title_id: titleId,
        canonical_key: title.canonical_key,
        title: title.title,
        original_title: title.original_title,
        tmdb_id: title.tmdb_id,
        imdb_id: title.imdb_id,
        poster_path: title.poster_path,
        poster_url: title.poster_url,
        media_type: title.media_type,
        year: title.year,
        platform: offer.platform,
        previous_platform: withdrawnFromSameType?.platform || null,
        platform_id: offer.platform_id,
        region: offer.region,
        offer_type: offer.offer_type,
        source,
        provider_url: offer.provider_url || null,
        availability_url: offer.availability_url || offer.link || null,
        source_url: offer.provider_url || offer.availability_url || offer.link || (source === 'tmdb' ? `https://www.themoviedb.org/${title.media_type === 'tv' ? 'tv' : 'movie'}/${title.tmdb_id}` : null),
        confidence: withdrawnFromSameType ? 'probable' : 'confirmed',
        notes: withdrawnFromSameType
          ? `New availability appeared on ${offer.platform} while ${withdrawnFromSameType.platform} disappeared in the same snapshot. This suggests a platform move but does not prove a licensing transfer.`
          : historical?.is_current === false
            ? 'Previously observed availability has returned in the latest catalogue snapshot.'
            : 'New availability observed compared with this title’s saved baseline.',
      });
    }
  }

  if (hasBaseline) {
    for (const [snapshotKey, previous] of existingCurrentByKey) {
      if (incomingByKey.has(snapshotKey)) continue;
      bulkOps.push({
        updateOne: {
          filter: { snapshot_key: snapshotKey },
          update: { $set: { is_current: false, removed_observed_at: now, checked_at: now } },
          upsert: false,
        },
      });
      pendingChanges.push({
        change_type: 'catalogue_removal',
        title_id: titleId,
        canonical_key: title.canonical_key,
        title: title.title,
        original_title: title.original_title,
        tmdb_id: title.tmdb_id,
        imdb_id: title.imdb_id,
        poster_path: title.poster_path,
        poster_url: title.poster_url,
        media_type: title.media_type,
        year: title.year,
        platform: previous.platform,
        platform_id: previous.platform_id,
        region: previous.region,
        offer_type: previous.offer_type,
        provider_url: previous.provider_url || null,
        availability_url: previous.availability_url || previous.link || null,
        source,
        confidence: 'probable',
        notes: 'Provider is no longer present in the latest catalogue snapshot. This is not an announced expiry date.',
      });
    }
  }

  if (bulkOps.length) {
    if (typeof availabilityCol.bulkWrite === 'function') {
      await availabilityCol.bulkWrite(bulkOps, { ordered: false });
    } else {
      for (const op of bulkOps) {
        await availabilityCol.updateOne(op.updateOne.filter, op.updateOne.update, { upsert: op.updateOne.upsert });
      }
    }
  }

  let recordedChanges = 0;
  for (const input of pendingChanges) {
    const change = await recordChangeFn(input);
    if (change) {
      recordedChanges += 1;
      if (typeof notify === 'function') await notify(change);
    }
  }

  await db.collection('titles').updateOne(
    { canonical_key: title.canonical_key },
    { $set: { [`source_baselines.${source}`]: true, [`source_checked_at.${source}`]: now } },
  );
  return { offers: incomingByKey.size, changes: recordedChanges };
}

export async function scanTmdbTitle(item, mediaType, { bot = null, notify = true } = {}) {
  const [detail, externalIds, providers] = await Promise.all([
    tmdb.details(mediaType, item.id),
    tmdb.externalIds(mediaType, item.id).catch((error) => {
      console.warn(`[tmdb] external IDs unavailable for ${mediaType}:${item.id}: ${error.message}`);
      return {};
    }),
    tmdb.watchProviders(mediaType, item.id),
  ]);
  const title = await saveTitle({ item: { ...item, ...detail, external_ids: externalIds }, mediaType, source: 'tmdb' });
  const offers = tmdbOffers(providers);
  const { changes } = await reconcileOffers(title, offers, {
    source: 'tmdb',
    notify: notify && bot ? (change) => notifyRealtime(bot, change) : null,
  });
  return { title: title.title, offers: offers.length, changes, detail, externalIds, providers };
}

async function runTmdbTrending(bot, seenKeys = new Set()) {
  const targets = [];
  for (let page = 1; page <= config.tmdbTrendingPages; page += 1) {
    const response = await tmdb.trending(page);
    for (const item of response.results || []) {
      const mediaType = item.media_type === 'tv' ? 'tv' : item.media_type === 'movie' ? 'movie' : null;
      if (!mediaType || !item.id) continue;
      const scanKey = `${mediaType}:${item.id}`;
      if (seenKeys.has(scanKey)) continue;
      seenKeys.add(scanKey);
      targets.push({ item, mediaType });
    }
  }

  let scanned = 0;
  let changes = 0;
  await runPool(targets, config.tmdbSyncConcurrency, async ({ item, mediaType }) => {
    try {
      const res = await scanTmdbTitle(item, mediaType, { bot, notify: true });
      scanned += 1;
      changes += res.changes || 0;
    } catch (error) {
      console.error(`[tmdb] ${item.id} ${titleText(item)}: ${error.message}`);
    }
  });
  return { scanned, changes };
}

async function runTmdbRegionDiscover(bot, seenKeys = new Set()) {
  const regions = config.tmdbDiscoverRegions.length ? config.tmdbDiscoverRegions : ['IN'];
  const regionalLangs = ['', ...(config.tmdbDiscoverLanguages || [])];
  const targets = [];

  for (const region of regions) {
    for (let page = 1; page <= config.tmdbDiscoverPages; page += 1) {
      for (const lang of regionalLangs) {
        const mediaTypes = lang ? ['movie'] : ['movie', 'tv'];
        for (const mediaType of mediaTypes) {
          let response;
          try {
            response = await tmdb.discoverOtt({ mediaType, region, originalLanguage: lang, page });
          } catch (error) {
            console.warn(`[discover] ${region}/${lang || 'all'} ${mediaType} page ${page}: ${error.message}`);
            continue;
          }
          const sliceLimit = lang ? 8 : 20;
          for (const item of (response?.results || []).slice(0, sliceLimit)) {
            if (!item?.id) continue;
            const scanKey = `${mediaType}:${item.id}`;
            if (seenKeys.has(scanKey)) continue;
            seenKeys.add(scanKey);
            targets.push({ item, mediaType });
          }
        }
      }
    }
  }

  let scanned = 0;
  let changes = 0;
  await runPool(targets, config.tmdbSyncConcurrency, async ({ item, mediaType }) => {
    try {
      const res = await scanTmdbTitle(item, mediaType, { bot, notify: true });
      scanned += 1;
      changes += res.changes || 0;
    } catch (error) {
      console.error(`[discover] ${item.id} ${titleText(item)}: ${error.message}`);
    }
  });
  return { scanned, changes };
}

async function runWatchlistSync(bot, seenKeys = new Set()) {
  const db = getDatabase();
  const subscribers = await db.collection('watchlists')
    .find({ active: { $ne: false } }, { projection: { titles: 1 } })
    .toArray();
  const targets = [];
  for (const sub of subscribers) {
    for (const entry of sub.titles || []) {
      const tmdbId = Number(entry?.tmdb_id);
      const mediaType = entry?.media_type === 'tv' ? 'tv' : 'movie';
      if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) continue;
      const scanKey = `${mediaType}:${tmdbId}`;
      if (seenKeys.has(scanKey)) continue;
      seenKeys.add(scanKey);
      targets.push({ id: tmdbId, mediaType, title: entry.title || `TMDB ${tmdbId}` });
    }
  }

  let scanned = 0;
  let changes = 0;
  await runPool(targets.slice(0, 60), config.tmdbSyncConcurrency, async (target) => {
    try {
      const res = await scanTmdbTitle({ id: target.id, title: target.title }, target.mediaType, { bot, notify: true });
      scanned += 1;
      changes += res.changes || 0;
    } catch (error) {
      console.error(`[watchlist-sync] ${target.mediaType}:${target.id}: ${error.message}`);
    }
  });
  return { scanned, changes };
}

async function runWatchmode(bot) {
  if (!watchmode.enabled || !config.watchmodeDiscoveryScan) return 0;
  const db = getDatabase();
  const regions = await resolveWatchmodeRegions();
  const lastRun = await db.collection('ingestion_state').findOne({ key: 'watchmode_last_run' });
  if (lastRun?.at && Date.now() - new Date(lastRun.at).getTime() < config.watchmodeScanIntervalHours * 3600000) return 0;

  let scanned = 0;
  for (const region of regions) {
    for (let page = 1; page <= config.watchmodePagesPerRegion; page += 1) {
      const data = await watchmode.listTitles(region, page);
      const items = Array.isArray(data) ? data : (data?.titles || data?.title_results || data?.results || data?.items || []);
      for (const item of items.slice(0, config.watchmodeMaxTitlesPerRegion)) {
        const watchmodeId = item.id || item.title_id;
        if (!watchmodeId) continue;
        try {
          const mediaType = ['tv_series', 'tv_miniseries'].includes(item.type) ? 'tv' : 'movie';
          const sources = await watchmode.titleSources(watchmodeId, region);
          const sourceRows = Array.isArray(sources) ? sources : (sources?.sources || sources?.results || []);
          const title = await saveTitle({ item, mediaType, source: 'watchmode', externalId: watchmodeId });
          const offers = sourceRows.map((sourceRow) => ({
            region,
            platform: sourceRow.name || sourceRow.source_name || `Source ${sourceRow.source_id}`,
            platform_id: String(sourceRow.source_id || sourceRow.id || sourceRow.name || 'unknown'),
            offer_type: sourceRow.type || sourceRow.source_type || 'subscription',
            provider_url: sourceRow.web_url || null,
            availability_url: null,
          }));
          await reconcileOffers(title, offers, {
            source: 'watchmode',
            notify: (change) => notifyRealtime(bot, change),
          });
          scanned += 1;
        } catch (error) {
          console.error(`[watchmode] ${watchmodeId}: ${error.message}`);
        }
      }
    }
  }
  await db.collection('ingestion_state').updateOne(
    { key: 'watchmode_last_run' }, { $set: { at: new Date(), scanned } }, { upsert: true },
  );
  return scanned;
}

async function resolveWatchmodeRegions() {
  if (config.watchmodeRegions.length !== 1 || config.watchmodeRegions[0] !== 'ALL') {
    return config.watchmodeRegions;
  }
  if (!config.watchmodePaidFeatures) {
    throw new Error('WATCHMODE_REGIONS=ALL requires WATCHMODE_PAID_FEATURES=true and a plan enabled for global regions.');
  }
  const rows = await watchmode.regions();
  return (Array.isArray(rows) ? rows : rows?.regions || [])
    .filter((row) => row.plan_enabled === true)
    .map((row) => row.country)
    .filter(Boolean);
}

async function runWatchmodeChangeFeed(bot) {
  if (!watchmode.enabled || !config.watchmodePaidFeatures) return { scanned: 0, skipped: true };
  const db = getDatabase();
  const now = new Date();
  const state = await db.collection('ingestion_state').findOne({ key: 'watchmode_changes_last_run' });
  if (state?.at && now.getTime() - new Date(state.at).getTime() < config.watchmodeScanIntervalHours * 3600000) {
    return { scanned: 0, skipped: true };
  }

  const regions = await resolveWatchmodeRegions();
  const from = new Date((state?.at ? new Date(state.at).getTime() : now.getTime() - 24 * 3600000) - 2 * 3600000).toISOString();
  const to = now.toISOString();
  let page = 1;
  let totalPages = 1;
  let scanned = 0;
  const seenIds = new Set();

  while (page <= totalPages && page <= config.watchmodeChangeMaxPages && scanned < config.watchmodeChangeMaxTitles) {
    const response = await watchmode.changedSources(from, to, regions, page, 250);
    const ids = Array.isArray(response?.titles) ? response.titles : [];
    totalPages = Math.max(1, Number(response?.total_pages || 1));
    for (const rawId of ids) {
      const id = String(rawId);
      if (!id || seenIds.has(id) || scanned >= config.watchmodeChangeMaxTitles) continue;
      seenIds.add(id);
      try {
        const [detail, sourceData] = await Promise.all([
          watchmode.titleDetails(id),
          watchmode.titleSources(id, regions.join(',')),
        ]);
        if (!detail) continue;
        const mediaType = ['tv_series', 'tv_miniseries', 'tv_special'].includes(detail.type) || detail.tmdb_type === 'tv' ? 'tv' : 'movie';
        const title = await saveTitle({ item: { ...detail, id, tmdb_id: detail.tmdb_id }, mediaType, source: 'watchmode', externalId: id });
        const sourceRows = Array.isArray(sourceData) ? sourceData : (sourceData?.sources || sourceData?.results || []);
        const offers = sourceRows.map((row) => ({
          region: row.region || regions[0] || 'Global',
          platform: row.name || row.source_name || `Source ${row.source_id}`,
          platform_id: String(row.source_id || row.id || row.name || 'unknown'),
          offer_type: row.type || row.source_type || 'subscription',
          link: row.web_url || row.url || null,
        }));
        await reconcileOffers(title, offers, {
          source: 'watchmode', notify: (change) => notifyRealtime(bot, change),
        });
        scanned += 1;
      } catch (error) {
        console.error(`[watchmode-change] ${id}: ${error.message}`);
      }
    }
    page += 1;
  }

  await db.collection('ingestion_state').updateOne(
    { key: 'watchmode_changes_last_run' },
    { $set: { at: now, from, to, regions, scanned, pages_scanned: page - 1 } },
    { upsert: true },
  );
  return { scanned, skipped: false };
}

async function runWatchmodeCalendar(bot) {
  if (!watchmode.enabled) return { releases: 0, leaving: 0, skipped: true };
  const db = getDatabase();
  const now = new Date();
  const lastRun = await db.collection('ingestion_state').findOne({ key: 'watchmode_calendar_last_run' });
  if (lastRun?.at && now.getTime() - new Date(lastRun.at).getTime() < config.watchmodeScanIntervalHours * 3600000) {
    return { releases: 0, leaving: 0, skipped: true };
  }
  const iso = (date) => date.toISOString().slice(0, 10);
  const startDate = iso(new Date(now.getTime() - 2 * 86400000));
  const endDate = iso(new Date(now.getTime() + 14 * 86400000));
  let releaseCount = 0;
  let leavingCount = 0;

  if (config.watchmodePaidFeatures) {
    const releaseData = await watchmode.recentReleases(startDate, endDate, 100);
    const releases = Array.isArray(releaseData) ? releaseData : (releaseData?.releases || []);
    for (const item of releases) {
      const releaseDate = item.source_release_date || item.release_date || item.date;
      const titleId = item.tmdb_id ? `${item.tmdb_type === 'tv' ? 'tv' : 'movie'}:${item.tmdb_id}` : `watchmode:${item.id}`;
      const type = item.type === 'tv_series' ? 'series' : 'movie';
      const change = await recordChange({
        change_type: 'new_premiere',
        title_id: titleId,
        title: item.title || item.name || 'Unknown title',
        media_type: type,
        platform: item.source_name || 'Streaming service',
        platform_id: String(item.source_id || ''),
        region: item.region || 'US (Watchmode release feed)',
        release_date: releaseDate,
        source: 'watchmode',
        confidence: 'confirmed',
        source_url: item.tmdb_id ? `https://www.themoviedb.org/${item.tmdb_type === 'tv' ? 'tv' : 'movie'}/${item.tmdb_id}` : null,
        notes: 'Watchmode recent-release feed; primarily US release dates. Verify local territory dates.',
        detected_on: releaseDate || iso(now),
      });
      if (change) {
        releaseCount += 1;
        await notifyRealtime(bot, change);
      }
    }
  }

  try {
    const regions = await resolveWatchmodeRegions();
    const leavingData = await watchmode.leavingDates(regions, 10);
    const leaving = Array.isArray(leavingData) ? leavingData : (leavingData?.results || leavingData?.leaving || []);
    for (const item of leaving) {
      const titleId = item.id ? `watchmode:${item.id}` : `${item.title_type || 'title'}:${item.title || 'unknown'}`;
      const change = await recordChange({
        change_type: 'leaving_soon',
        title_id: titleId,
        title: item.title || 'Unknown title',
        media_type: item.title_type || null,
        platform: item.source_name || item.provider_name || 'Streaming service',
        platform_id: String(item.provider_id || item.source_id || ''),
        region: item.region || 'Global',
        leave_date: item.leaving_date || null,
        source: 'watchmode',
        confidence: 'confirmed',
        source_url: item.web_url || null,
        notes: 'Watchmode departure calendar. Dates can change and coverage varies by region/service.',
        detected_on: item.leaving_date || iso(now),
      });
      if (change) {
        leavingCount += 1;
        await notifyRealtime(bot, change);
      }
    }
  } catch (error) {
    console.warn(`[watchmode] leaving-date preview unavailable: ${error.message}`);
  }

  await db.collection('ingestion_state').updateOne(
    { key: 'watchmode_calendar_last_run' }, { $set: { at: new Date(), releases: releaseCount, leaving: leavingCount } }, { upsert: true },
  );
  return { releases: releaseCount, leaving: leavingCount };
}

export async function runCatalogSync(bot, { onProgress = null } = {}) {
  const db = getDatabase();
  const started = new Date();
  const seenKeys = new Set();
  const report = async (idx) => {
    if (typeof onProgress === 'function') await Promise.resolve(onProgress(idx)).catch(() => {});
  };

  let tmdbScanned = 0;
  let discoverScanned = 0;
  let watchlistScanned = 0;
  let changesDetected = 0;
  let watchmodeScanned = 0;
  let calendar = { releases: 0, leaving: 0 };
  let watchmodeChanges = { scanned: 0, skipped: true };
  let status = 'ok';
  let errorMessage = null;

  try {
    await report(0);
    const tmdbRes = await runTmdbTrending(bot, seenKeys);
    tmdbScanned = tmdbRes.scanned;
    changesDetected += tmdbRes.changes;

    await report(1);
    const discoverRes = await runTmdbRegionDiscover(bot, seenKeys);
    discoverScanned = discoverRes.scanned;
    changesDetected += discoverRes.changes;

    await report(2);
    const wlRes = await runWatchlistSync(bot, seenKeys);
    watchlistScanned = wlRes.scanned;
    changesDetected += wlRes.changes;

    await report(3);
    watchmodeScanned = await runWatchmode(bot);
    watchmodeChanges = await runWatchmodeChangeFeed(bot);
    calendar = await runWatchmodeCalendar(bot);
  } catch (error) {
    status = 'error';
    errorMessage = error.message;
    console.error('[collector]', error);
  }

  const finished = new Date();
  const durationMs = finished.getTime() - started.getTime();
  await db.collection('source_runs').insertOne({
    source: 'catalog-sync',
    started_at: started,
    finished_at: finished,
    duration_ms: durationMs,
    tmdb_scanned: tmdbScanned,
    discover_scanned: discoverScanned,
    watchlist_scanned: watchlistScanned,
    changes_detected: changesDetected,
    watchmode_scanned: watchmodeScanned,
    watchmode_changes: watchmodeChanges,
    calendar,
    status,
    error: errorMessage,
  });

  return {
    tmdbScanned,
    discoverScanned,
    watchlistScanned,
    changesDetected,
    watchmodeScanned,
    watchmodeChanges,
    calendar,
    durationMs,
    status,
  };
}
