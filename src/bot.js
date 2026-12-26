import { Bot, InlineKeyboard } from 'grammy';
import { ObjectId } from 'mongodb';
import { config, FOOTER } from './config.js';
import { getDatabase } from './db.js';
import { tmdb as defaultTmdb } from './sources/tmdb.js';
import { omdb as defaultOmdb } from './sources/omdb.js';
import { xloopSite as defaultXloopSite } from './sources/xloop-site.js';
import { scanTmdbTitle, runCatalogSync as defaultRunCatalogSync } from './services/catalog-sync.js';
import { recordChange } from './services/change-service.js';
import { notifyRealtime as defaultNotifyRealtime } from './services/notifications.js';
import { formatAnnouncement, formatTipFooter, pickTip } from './services/branding.js';
import { startRadarProgress } from './services/radar-ui.js';
import { formatAvailabilityReport, formatChange, getPosterUrl, escapeHtml } from './utils/format.js';
import { safeObjectId } from './utils/normalize.js';
import { retryTelegramCall } from './http-helpers.js';

export const PUBLIC_COMMANDS = Object.freeze([
  { command: 'start', description: 'Open Xloop OTT RADAR menu' },
  { command: 'menu', description: 'Browse OTT tracker actions' },
  { command: 'check', description: 'Check live OTT platforms & poster for a title' },
  { command: 'search', description: 'Search TMDB and track or check' },
  { command: 'trending', description: 'Weekly trending titles & quick OTT lookup' },
  { command: 'upcoming', description: 'Upcoming India & OTT releases' },
  { command: 'today', description: 'Verified updates from last 24h' },
  { command: 'week', description: 'Verified updates from last 7 days' },
  { command: 'in', description: 'India OTT updates (last 7 days)' },
  { command: 'watchlist', description: 'View and manage your watchlist' },
  { command: 'add', description: 'Add a movie or series to watchlist' },
  { command: 'prefs', description: 'Notification & region settings' },
  { command: 'status', description: 'Collector, API & database status' },
  { command: 'help', description: 'Show all commands' },
]);

export const ADMIN_ONLY_COMMANDS = Object.freeze([
  { command: 'scan', description: 'Admin: run OTT catalog sync now' },
  { command: 'broadcast', description: 'Admin: announce update to subscribers' },
  { command: 'review', description: 'Admin: view pending evidence reports' },
  { command: 'approve', description: 'Admin: approve an evidence ID' },
  { command: 'reject', description: 'Admin: reject an evidence ID' },
]);

export const ADMIN_MENU_COMMANDS = Object.freeze([
  ...PUBLIC_COMMANDS,
  ...ADMIN_ONLY_COMMANDS,
]);

export function buildUserHelpText({ admin = false } = {}) {
  const userLines = [
    `<b>${escapeHtml(config.botName)} - Commands</b>`,
    '',
    '<b>Live Lookup &amp; Posters</b>',
    '/check TITLE - Check India &amp; global OTT platforms, IMDb score, Xloop link &amp; poster',
    '/ott TITLE - Shortcut for /check (or just send any title in private chat)',
    '/search TITLE - Search TMDB with Check OTT &amp; Watchlist buttons',
    '/trending - Live weekly trending movies &amp; series',
    '/menu - Open interactive quick menu',
    '',
    '<b>Catalogue Updates</b>',
    '/today - Changes detected in the last 24 hours',
    '/week - Changes detected in the last 7 days',
    '/in · /india - India (IN) OTT arrivals &amp; changes',
    '/region CC - Filter changes by country code (e.g. US, GB)',
    '/platform NAME - Filter by OTT app (e.g. Netflix, Prime Video)',
    '/upcoming · /leaving · /dubbed · /oldott · /extended',
    '/status - Collector scan telemetry, API health &amp; totals',
    '',
    '<b>Watchlist &amp; Alerts</b>',
    '/watchlist · /add TITLE · /remove TITLE',
    '/prefs - Toggle alerts, daily digest &amp; region focus',
    '/subscribe · /unsubscribe',
    '',
    '<b>Evidence Reports</b>',
    '/reportdub TITLE | PLATFORM | REGION | LANGUAGE | URL',
    '/reportextended TITLE | PLATFORM | REGION | VERSION | URL',
  ];

  const adminLines = admin ? [
    '',
    '<b>Admin Commands</b>',
    '/scan - Run TMDB trending + India regional OTT + Watchlist sync now',
    '/broadcast MSG - Send formatted announcement (From admin @Janigaduu)',
    '/review - List pending evidence reports',
    '/approve ID · /reject ID - Moderate submitted evidence',
  ] : [];

  return [
    ...userLines,
    ...adminLines,
    '',
    formatTipFooter(pickTip('welcome', 0)),
  ].join('\n');
}

export async function syncCommandMenus(bot) {
  await retryTelegramCall(() => bot.api.setMyCommands([...PUBLIC_COMMANDS]), { attempts: 3, delayMs: 800 });
  const syncedAdmins = [];
  for (const adminId of config.adminIds) {
    try {
      await retryTelegramCall(
        () => bot.api.setMyCommands([...ADMIN_MENU_COMMANDS], { scope: { type: 'chat', chat_id: adminId } }),
        { attempts: 2, delayMs: 600 },
      );
      syncedAdmins.push(adminId);
    } catch (error) {
      console.warn(`[commands] skipped admin ${adminId}: ${error.message}`);
    }
  }
  return { publicCount: PUBLIC_COMMANDS.length, adminIds: syncedAdmins };
}

function parseFields(text) {
  return String(text || '').split('|').map((part) => part.trim());
}

function isAdmin(userId) {
  return config.adminIds.has(Number(userId));
}

function dateWindow(days) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

function mainMenuKeyboard() {
  return new InlineKeyboard()
    .text('Trending Now', 'menu:trending')
    .text('Upcoming', 'menu:upcoming')
    .row()
    .text('Today Updates', 'menu:today')
    .text('India (IN) OTT', 'menu:in')
    .row()
    .text('Last 7 Days', 'menu:week')
    .text('My Watchlist', 'menu:watchlist')
    .row()
    .text('Preferences', 'menu:prefs')
    .text('Bot Status', 'menu:status')
    .row()
    .text('Help & Guide', 'menu:help');
}

function safeAnswerCbQuery(ctx, options = undefined) {
  if (typeof ctx?.answerCbQuery !== 'function') return Promise.resolve();
  return ctx.answerCbQuery(options).catch(() => {});
}

async function safeEditMessageText(ctx, text, opts = {}) {
  try {
    if (typeof ctx?.editMessageText === 'function') {
      return await ctx.editMessageText(text, opts);
    }
  } catch (error) {
    const desc = String(error?.description || error?.message || '');
    if (/message is not modified/i.test(desc)) return null;
  }
  return ctx.reply(text, opts);
}

function buildPrefsKeyboard(doc = {}) {
  const realtime = doc.realtime_enabled !== false && doc.active !== false;
  const digest = doc.daily_digest_enabled !== false && doc.active !== false;
  const indiaOnly = Array.isArray(doc.preferred_regions) && doc.preferred_regions.length === 1 && doc.preferred_regions[0] === 'IN';
  return new InlineKeyboard()
    .text(`Realtime Alerts: ${realtime ? 'ON' : 'OFF'}`, 'prefs:toggle_realtime')
    .row()
    .text(`Daily Digest: ${digest ? 'ON' : 'OFF'}`, 'prefs:toggle_digest')
    .row()
    .text(`Regions: ${indiaOnly ? 'India (IN) Only' : 'India + Global'}`, 'prefs:toggle_region')
    .row()
    .text('Back to Menu', 'menu:home');
}

async function replyChunkedHtml(ctx, heading, blocks = [], tipSituation = 'today', extraKeyboard = undefined, progress = null) {
  const footer = formatTipFooter(pickTip(tipSituation, blocks.length));
  if (!blocks.length) {
    const emptyText = [
      heading,
      '',
      'No matching verified records found in the database yet.',
      '',
      formatTipFooter(pickTip('empty', 0)),
    ].join('\n');
    const opts = {
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...(extraKeyboard ? { reply_markup: extraKeyboard } : {}),
    };
    if (progress) return progress.replace(emptyText, extraKeyboard ? { reply_markup: extraKeyboard } : {});
    return ctx.reply(emptyText, opts);
  }

  let chunk = `${heading}\n\n`;
  const sentMessages = [];
  for (let idx = 0; idx < blocks.length; idx += 1) {
    const block = blocks[idx];
    const addition = (chunk === `${heading}\n\n` ? '' : '\n\n') + block;
    if (chunk.length + addition.length > 3300) {
      sentMessages.push(chunk);
      chunk = block;
    } else {
      chunk += addition;
    }
  }
  if (chunk) sentMessages.push(chunk);

  for (let i = 0; i < sentMessages.length; i += 1) {
    const isLast = i === sentMessages.length - 1;
    const body = isLast ? `${sentMessages[i]}\n\n${footer}` : sentMessages[i];
    const markupObj = isLast && extraKeyboard ? { reply_markup: extraKeyboard } : {};
    if (i === 0 && progress) {
      await progress.replace(body, markupObj);
    } else {
      await ctx.reply(body, {
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        ...markupObj,
      });
    }
  }
}

export function createBot({
  dbOverride = null,
  tmdbClient = defaultTmdb,
  omdbClient = defaultOmdb,
  xloopSiteClient = defaultXloopSite,
  runCatalogSyncFn = defaultRunCatalogSync,
  notifyRealtimeFn = defaultNotifyRealtime,
  scheduleBackground = null,
} = {}) {
  const bot = new Bot(config.telegramToken);
  const dbRef = () => dbOverride || getDatabase();
  const deferWork = (promise) => {
    const safePromise = Promise.resolve(promise).catch((error) => {
      console.error('[background-task]', error?.message || error);
    });
    if (typeof scheduleBackground === 'function') scheduleBackground(safePromise);
    return safePromise;
  };

  async function sendChanges(ctx, query, heading, tipSituation = 'today') {
    const db = dbRef();
    const rows = await db.collection('changes').find(query).sort({ detected_at: -1 }).limit(12).toArray();
    const blocks = rows.map(formatChange);
    return replyChunkedHtml(ctx, heading, blocks, tipSituation);
  }

  async function ensureSubscriber(ctx) {
    const db = dbRef();
    const chatId = ctx.chat?.id ?? ctx.from?.id;
    await db.collection('watchlists').updateOne(
      { chat_id: chatId },
      {
        $set: {
          chat_id: chatId,
          user_id: ctx.from?.id,
          username: ctx.from?.username || null,
          active: true,
          realtime_enabled: true,
          daily_digest_enabled: true,
          updated_at: new Date(),
        },
        $setOnInsert: { titles: [], preferred_regions: [], created_at: new Date() },
      },
      { upsert: true },
    );
  }

  async function renderInstantAvailability(ctx, mediaType, tmdbId, seedItem = null, progress = null) {
    if (progress) await progress.step(1, { minGapMs: 0 });
    const [detail, externalIds, providers] = await Promise.all([
      tmdbClient.details(mediaType, tmdbId).catch(() => seedItem || {}),
      tmdbClient.externalIds(mediaType, tmdbId).catch(() => ({})),
      tmdbClient.watchProviders(mediaType, tmdbId).catch(() => ({ results: {} })),
    ]);

    const item = { ...(seedItem || {}), ...(detail || {}), id: tmdbId };
    const title = item.title || item.name || `TMDB ${tmdbId}`;
    const yearStr = String(item.release_date || item.first_air_date || '').slice(0, 4);
    const imdbId = externalIds?.imdb_id || item.imdb_id || '';

    if (progress) await progress.step(2, { minGapMs: 0 });
    const [omdbData, xloopMatch] = await Promise.all([
      omdbClient?.enabled
        ? omdbClient.lookup({ imdbId, title, year: yearStr, mediaType }).catch(() => null)
        : Promise.resolve(null),
      xloopSiteClient?.enabled
        ? xloopSiteClient.findTitle({ title, year: yearStr, tmdbId, imdbId, mediaType }).catch(() => null)
        : Promise.resolve(null),
    ]);

    const regions = [...new Set([...config.tmdbDiscoverRegions, ...config.watchmodeRegions])];
    const fullReport = formatAvailabilityReport({
      item,
      mediaType,
      providersByRegion: providers?.results || {},
      regions,
      externalIds,
      omdbData,
      xloopMatch,
      tip: pickTip('check', tmdbId),
      footer: FOOTER,
      maxLength: 3800,
    });

    const keyboard = new InlineKeyboard()
      .text('+ Add to Watchlist', `add:${mediaType}:${tmdbId}`)
      .text('Refresh OTT', `check:${mediaType}:${tmdbId}`);
    if (xloopMatch?.watchUrl) {
      keyboard.row().url('Watch / Download on Xloop', xloopMatch.watchUrl);
    } else if (config.xloopSiteUrl) {
      keyboard.row().url('Search on Xloop Site', `${config.xloopSiteUrl}/?q=${encodeURIComponent(title)}`);
    }

    const poster = getPosterUrl({ ...item, omdb_poster: omdbData?.posterUrl || null });
    if (poster) {
      const caption = fullReport.length <= 1000
        ? fullReport
        : formatAvailabilityReport({
          item,
          mediaType,
          providersByRegion: providers?.results || {},
          regions,
          externalIds,
          omdbData,
          xloopMatch,
          tip: pickTip('check', tmdbId),
          footer: FOOTER,
          maxLength: 960,
        });
      try {
        if (progress) await progress.cleanup();
        await ctx.replyWithPhoto(poster, {
          caption,
          parse_mode: 'HTML',
          reply_markup: keyboard,
        });
        if (fullReport.length > 1000) {
          await ctx.reply(fullReport, {
            parse_mode: 'HTML',
            disable_web_page_preview: true,
          });
        }
        return;
      } catch {
        // Fall through to rich text card when Telegram rejects remote poster URL.
      }
    }

    if (progress) {
      await progress.replace(fullReport, { reply_markup: keyboard });
    } else {
      await ctx.reply(fullReport, {
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: keyboard,
      });
    }
  }

  async function sendStatusCard(ctx) {
    const db = dbRef();
    const [latest, titleCount, availCount, changeCount, subscribers] = await Promise.all([
      db.collection('source_runs').findOne({ source: 'catalog-sync' }, { sort: { started_at: -1 } }),
      db.collection('titles').countDocuments(),
      db.collection('availability').countDocuments({ is_current: true }),
      db.collection('changes').countDocuments(),
      db.collection('watchlists').countDocuments({ active: { $ne: false } }),
    ]);
    const lastRun = latest?.finished_at ? new Date(latest.finished_at).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : 'Initial sync running';
    const health = latest?.status === 'ok' ? 'OK' : latest?.status || 'Active';
    const runDetail = latest
      ? `${(latest.tmdb_scanned || 0) + (latest.discover_scanned || 0)} titles in ${((latest.duration_ms || 0) / 1000).toFixed(1)}s`
      : 'Syncing in background';
    const apis = [
      `TMDB: ${config.tmdbToken || config.tmdbApiKey ? 'Connected' : 'Missing'}`,
      `OMDb: ${omdbClient?.enabled ? 'Connected' : 'Off'}`,
      `Xloop Site: ${xloopSiteClient?.enabled ? 'Connected' : 'Off'}`,
      `Watchmode: ${config.watchmodeKey ? (config.watchmodePaidFeatures ? 'Paid Feed' : 'Standard') : 'TMDB Mode'}`,
    ];
    const lines = [
      `<b>${escapeHtml(config.botName)} - Status</b>`,
      '',
      `<b>Collector:</b> ${escapeHtml(health)} (${escapeHtml(runDetail)})`,
      `<b>Last scan:</b> ${escapeHtml(lastRun)}`,
      `<b>Tracked titles:</b> ${titleCount}`,
      `<b>Active OTT offers:</b> ${availCount}`,
      `<b>Detected changes:</b> ${changeCount}`,
      `<b>Active subscribers:</b> ${subscribers}`,
      `<b>Regions:</b> ${escapeHtml(config.tmdbDiscoverRegions.join(', '))} · Languages: ${escapeHtml((config.tmdbDiscoverLanguages || []).join(', ').toUpperCase() || 'ALL')}`,
      `<b>APIs:</b> ${escapeHtml(apis.join(' | '))}`,
      '',
      formatTipFooter(pickTip('status', titleCount)),
    ];
    return ctx.reply(lines.join('\n'), { parse_mode: 'HTML', disable_web_page_preview: true });
  }

  async function sendWatchlistCard(ctx) {
    const db = dbRef();
    const list = await db.collection('watchlists').findOne({ chat_id: ctx.chat.id });
    const titles = list?.titles || [];
    if (!titles.length) {
      return ctx.reply(
        [
          '<b>Your Watchlist</b>',
          '',
          'Your watchlist is currently empty. Use <code>/add TITLE</code> or <code>/check TITLE</code> to track any movie or series.',
          '',
          formatTipFooter(pickTip('watchlist', 0)),
        ].join('\n'),
        { parse_mode: 'HTML' },
      );
    }
    const keyboard = new InlineKeyboard();
    const lines = titles.slice(0, 12).map((item, idx) => {
      const label = item.media_type === 'tv' ? 'Series' : 'Movie';
      keyboard
        .text(`Check ${String(item.title || '').slice(0, 14)}`, `check:${item.media_type}:${item.tmdb_id}`)
        .text('Remove', `rm:${item.media_type}:${item.tmdb_id}`)
        .row();
      return `${idx + 1}. <b>${escapeHtml(item.title)}</b> (${label})`;
    });
    return ctx.reply(
      [
        `<b>Your Watchlist (${titles.length})</b>`,
        '',
        ...lines,
        '',
        formatTipFooter(pickTip('watchlist', titles.length)),
      ].join('\n'),
      { parse_mode: 'HTML', reply_markup: keyboard },
    );
  }

  async function sendPrefsCard(ctx, edit = false) {
    const db = dbRef();
    const doc = (await db.collection('watchlists').findOne({ chat_id: ctx.chat.id })) || {};
    const text = [
      '<b>Notification &amp; Region Preferences</b>',
      '',
      `<b>Realtime Alerts:</b> ${doc.realtime_enabled !== false && doc.active !== false ? 'ON' : 'OFF'}`,
      `<b>Daily Digest (${config.digestHour}:00 ${escapeHtml(config.timezone)}):</b> ${doc.daily_digest_enabled !== false && doc.active !== false ? 'ON' : 'OFF'}`,
      `<b>Region Focus:</b> ${Array.isArray(doc.preferred_regions) && doc.preferred_regions.length === 1 && doc.preferred_regions[0] === 'IN' ? 'India (IN) Only' : 'India + Global'}`,
      '',
      formatTipFooter(pickTip('alerts', 0)),
    ].join('\n');
    const opts = { parse_mode: 'HTML', reply_markup: buildPrefsKeyboard(doc) };
    if (edit && typeof ctx.editMessageText === 'function') {
      return ctx.editMessageText(text, opts);
    }
    return ctx.reply(text, opts);
  }

  async function sendTrendingFeed(ctx) {
    const progress = await startRadarProgress(ctx, { mode: 'trending', query: 'Weekly Trending (IN + Global)' });
    let data;
    try {
      data = await tmdbClient.trending(1);
    } catch (error) {
      console.error('[trending]', error?.message || error);
      return progress.replace(
        `Could not reach TMDB trending feed right now. Please try again shortly.\n\n<b>${escapeHtml(FOOTER)}</b>`,
      );
    }
    await progress.step(1, { minGapMs: 0 });
    const items = (data?.results || []).filter((r) => ['movie', 'tv'].includes(r?.media_type)).slice(0, 6);
    if (!items.length) {
      return progress.replace(`No trending titles returned right now.\n\n<b>${escapeHtml(FOOTER)}</b>`);
    }
    const keyboard = new InlineKeyboard();
    const lines = items.map((item, idx) => {
      const name = item.title || item.name || 'Untitled';
      const year = String(item.release_date || item.first_air_date || '').slice(0, 4) || '—';
      const score = Number(item.vote_average) > 0 ? ` · TMDB ${Number(item.vote_average).toFixed(1)}` : '';
      keyboard
        .text(`${idx + 1}. Check OTT`, `check:${item.media_type}:${item.id}`)
        .text('+ Watchlist', `add:${item.media_type}:${item.id}`)
        .row();
      return `${idx + 1}. <b>${escapeHtml(name)}</b> (${item.media_type === 'tv' ? 'Series' : 'Movie'} · ${year}${score})`;
    });
    return progress.replace(
      [
        '<b>OTT RADAR - Weekly Trending</b>',
        '',
        ...lines,
        '',
        formatTipFooter(pickTip('trending', items.length)),
      ].join('\n'),
      { reply_markup: keyboard },
    );
  }

  async function sendUpcomingFeed(ctx) {
    const db = dbRef();
    const stored = await db.collection('changes')
      .find({ change_type: { $in: ['new_premiere', 'new_season', 'new_episode'] }, release_date: { $gte: new Date().toISOString().slice(0, 10) } })
      .sort({ release_date: 1 })
      .limit(10)
      .toArray();
    if (stored.length) {
      return replyChunkedHtml(ctx, '<b>Upcoming OTT Releases</b>', stored.map(formatChange), 'upcoming');
    }

    const progress = await startRadarProgress(ctx, { mode: 'upcoming', query: 'India (IN) Upcoming Calendar' });
    let upcomingMovies = [];
    let onAirShows = [];
    try {
      const [mRes, tRes] = await Promise.all([
        typeof tmdbClient.upcoming === 'function' ? tmdbClient.upcoming({ region: 'IN', page: 1 }).catch(() => ({ results: [] })) : Promise.resolve({ results: [] }),
        typeof tmdbClient.onTheAir === 'function' ? tmdbClient.onTheAir({ page: 1 }).catch(() => ({ results: [] })) : Promise.resolve({ results: [] }),
      ]);
      upcomingMovies = (mRes?.results || []).slice(0, 5).map((item) => ({ ...item, media_type: 'movie' }));
      onAirShows = (tRes?.results || []).slice(0, 3).map((item) => ({ ...item, media_type: 'tv' }));
    } catch (error) {
      console.error('[upcoming]', error?.message || error);
    }

    const combined = [...upcomingMovies, ...onAirShows];
    if (!combined.length) {
      return replyChunkedHtml(ctx, '<b>Upcoming OTT &amp; Release Radar</b>', [], 'upcoming', undefined, progress);
    }
    await progress.step(1, { minGapMs: 0 });
    const keyboard = new InlineKeyboard();
    const lines = combined.slice(0, 6).map((item, idx) => {
      const name = item.title || item.name || 'Untitled';
      const relDate = item.release_date || item.first_air_date || 'TBA';
      const label = item.media_type === 'tv' ? 'Series' : 'Movie';
      keyboard
        .text(`${idx + 1}. Check OTT`, `check:${item.media_type}:${item.id}`)
        .text('+ Watchlist', `add:${item.media_type}:${item.id}`)
        .row();
      return `${idx + 1}. <b>${escapeHtml(name)}</b> (${label} · ${escapeHtml(relDate)})`;
    });
    return progress.replace(
      [
        '<b>Upcoming Releases &amp; Active Series (IN / Global)</b>',
        '',
        ...lines,
        '',
        formatTipFooter(pickTip('upcoming', combined.length)),
      ].join('\n'),
      { reply_markup: keyboard },
    );
  }

  bot.command('start', async (ctx) => {
    await ensureSubscriber(ctx);
    if (isAdmin(ctx.from?.id)) {
      void retryTelegramCall(
        () => bot.api.setMyCommands([...ADMIN_MENU_COMMANDS], { scope: { type: 'chat', chat_id: ctx.from.id } }),
        { attempts: 2, delayMs: 500 },
      ).catch(() => {});
    }
    const welcome = [
      `<b>Welcome to ${escapeHtml(config.botName)}</b>`,
      'India + worldwide OTT release tracker, poster lookup, IMDb ratings, and Xloop availability radar.',
      '',
      '<b>Quick Actions</b>',
      'Send <code>/check TITLE</code> (or type any movie name here) to check live OTT platforms and download availability, or use the menu below.',
      '',
      formatTipFooter(pickTip('welcome', 0)),
    ].join('\n');
    await ctx.reply(welcome, {
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_markup: mainMenuKeyboard(),
    });
  });

  bot.command('menu', async (ctx) => {
    await ctx.reply(
      `<b>${escapeHtml(config.botName)} - Menu</b>\n\n<i>Select an action below or send <code>/check TITLE</code>.</i>\n\n<b>${escapeHtml(FOOTER)}</b>`,
      { parse_mode: 'HTML', reply_markup: mainMenuKeyboard() },
    );
  });

  bot.command('help', async (ctx) => {
    const admin = isAdmin(ctx.from?.id);
    await ctx.reply(buildUserHelpText({ admin }), { parse_mode: 'HTML', disable_web_page_preview: true });
  });

  bot.command('subscribe', async (ctx) => {
    await ensureSubscriber(ctx);
    await ctx.reply(
      [
        '<b>Alerts Enabled</b>',
        '',
        'Realtime OTT alerts and daily morning digest are now turned ON.',
        '',
        formatTipFooter(pickTip('alerts', 1)),
      ].join('\n'),
      { parse_mode: 'HTML' },
    );
  });

  bot.command('unsubscribe', async (ctx) => {
    await dbRef().collection('watchlists').updateOne(
      { chat_id: ctx.chat.id },
      { $set: { active: false, updated_at: new Date() } },
    );
    await ctx.reply(
      [
        '<b>Alerts Paused</b>',
        '',
        'Notifications are paused. Your saved watchlist titles remain safe — send /subscribe anytime to resume.',
        '',
        formatTipFooter(pickTip('watchlist', 0)),
      ].join('\n'),
      { parse_mode: 'HTML' },
    );
  });

  bot.command('today', (ctx) => sendChanges(ctx, { detected_at: { $gte: dateWindow(1) } }, '<b>OTT RADAR - Last 24 Hours</b>', 'today'));
  bot.command('week', (ctx) => sendChanges(ctx, { detected_at: { $gte: dateWindow(7) } }, '<b>OTT RADAR - Last 7 Days</b>', 'today'));
  bot.command(['in', 'india'], (ctx) => sendChanges(ctx, { region: /^IN/i, detected_at: { $gte: dateWindow(7) } }, '<b>OTT RADAR - India (IN) Updates</b>', 'today'));
  bot.command('region', async (ctx) => {
    const raw = String(ctx.match || '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(raw)) {
      return ctx.reply('Usage: /region IN (use a 2-letter country code such as IN, US, or GB)');
    }
    return sendChanges(ctx, { region: new RegExp(`^${raw}`, 'i') }, `<b>OTT RADAR - Region: ${escapeHtml(raw)}</b>`, 'today');
  });
  bot.command('status', sendStatusCard);
  bot.command('trending', sendTrendingFeed);
  bot.command('dubbed', (ctx) => sendChanges(ctx, { change_type: 'new_dub', confidence: 'confirmed' }, '<b>Confirmed Dubbed Audio Additions</b>', 'evidence'));
  bot.command('oldott', (ctx) => sendChanges(ctx, { year: { $lte: new Date().getFullYear() - 1 }, change_type: { $in: ['catalogue_addition', 'catalogue_return', 'platform_transfer'] } }, '<b>Older Titles - New OTT Arrivals</b>', 'today'));
  bot.command('extended', (ctx) => sendChanges(ctx, { change_type: 'extended_cut', confidence: 'confirmed' }, '<b>Extended &amp; Director Cut Additions</b>', 'evidence'));
  bot.command('leaving', (ctx) => sendChanges(ctx, { change_type: 'leaving_soon', leave_date: { $gte: new Date().toISOString().slice(0, 10) } }, '<b>Leaving OTT Soon</b>', 'alerts'));
  bot.command('upcoming', sendUpcomingFeed);

  bot.command('platform', async (ctx) => {
    const name = String(ctx.match || '').trim();
    if (!name) return ctx.reply('Usage: /platform Netflix');
    return sendChanges(ctx, { platform: { $regex: name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } }, `<b>Platform: ${escapeHtml(name)}</b>`, 'today');
  });

  async function handleCheckQuery(ctx, rawQuery) {
    const query = String(rawQuery || '').trim();
    if (!query) return ctx.reply('Usage: /check Movie or Series Title');
    const progress = await startRadarProgress(ctx, { mode: 'check', query });
    let results;
    try {
      results = await tmdbClient.search(query);
    } catch (error) {
      console.error('[check-search]', error?.message || error);
      return progress.replace(
        `Could not reach TMDB right now for <code>${escapeHtml(query)}</code>. Please try again in a moment.\n\n<b>${escapeHtml(FOOTER)}</b>`,
      );
    }
    if (!results.length) {
      return progress.replace(
        `No matching movie or series found for <code>${escapeHtml(query)}</code>.\n\n<b>${escapeHtml(FOOTER)}</b>`,
      );
    }
    const top = results[0];
    const mediaType = top.media_type === 'tv' ? 'tv' : 'movie';
    return renderInstantAvailability(ctx, mediaType, top.id, top, progress);
  }

  bot.command(['check', 'ott'], (ctx) => handleCheckQuery(ctx, ctx.match));

  bot.command('search', async (ctx) => {
    const query = String(ctx.match || '').trim();
    if (!query) return ctx.reply('Usage: /search Interstellar');
    const progress = await startRadarProgress(ctx, { mode: 'search', query });
    let results;
    try {
      results = await tmdbClient.search(query);
    } catch (error) {
      console.error('[search]', error?.message || error);
      return progress.replace(
        `Could not reach TMDB right now for <code>${escapeHtml(query)}</code>. Please try again shortly.\n\n<b>${escapeHtml(FOOTER)}</b>`,
      );
    }
    if (!results.length) return progress.replace(`No matching title found in TMDB for <code>${escapeHtml(query)}</code>.`);
    await progress.step(1, { minGapMs: 0 });
    const keyboard = new InlineKeyboard();
    const lines = results.slice(0, 6).map((item, index) => {
      const name = item.title || item.name;
      const year = (item.release_date || item.first_air_date || '').slice(0, 4) || '—';
      const mediaType = item.media_type === 'tv' ? 'tv' : 'movie';
      keyboard
        .text(`${index + 1}. Check OTT`, `check:${mediaType}:${item.id}`)
        .text('+ Watchlist', `add:${mediaType}:${item.id}`)
        .row();
      return `${index + 1}. <b>${escapeHtml(name)}</b> (${mediaType === 'tv' ? 'Series' : 'Movie'} · ${year})`;
    });
    return progress.replace(
      [
        `<b>Search Results: ${escapeHtml(query)}</b>`,
        '',
        ...lines,
        '',
        formatTipFooter(pickTip('search', results.length)),
      ].join('\n'),
      { reply_markup: keyboard },
    );
  });

  bot.callbackQuery(/^check:(movie|tv):(\d+)$/, async (ctx) => {
    const [, mediaType, rawId] = ctx.match;
    await safeAnswerCbQuery(ctx, { text: 'Scanning OTT & ratings...' });
    const progress = await startRadarProgress(ctx, { mode: 'check', query: `TMDB ${mediaType.toUpperCase()} #${rawId}` });
    await renderInstantAvailability(ctx, mediaType, Number(rawId), null, progress);
  });

  bot.callbackQuery(/^add:(movie|tv):(\d+)$/, async (ctx) => {
    const [, mediaType, rawId] = ctx.match;
    const tmdbId = Number(rawId);
    const item = await tmdbClient.details(mediaType, tmdbId).catch(() => ({ id: tmdbId, title: `TMDB ${tmdbId}` }));
    const name = item.title || item.name || `TMDB ${tmdbId}`;
    const db = dbRef();
    await db.collection('watchlists').updateOne(
      { chat_id: ctx.chat.id },
      {
        $set: { active: true, updated_at: new Date() },
        $setOnInsert: { user_id: ctx.from.id, preferred_regions: [], created_at: new Date() },
        $addToSet: { titles: { tmdb_id: tmdbId, media_type: mediaType, title: name } },
      },
      { upsert: true },
    );
    await safeAnswerCbQuery(ctx, { text: 'Added to watchlist' });
    await ctx.reply(
      `Added <b>${escapeHtml(name)}</b> to your watchlist.\n\n${formatTipFooter(pickTip('watchlist', tmdbId))}`,
      { parse_mode: 'HTML' },
    );
    deferWork(scanTmdbTitle({ ...item, id: tmdbId }, mediaType, { bot, notify: true }));
  });

  bot.callbackQuery(/^rm:(movie|tv):(\d+)$/, async (ctx) => {
    const [, mediaType, rawId] = ctx.match;
    const tmdbId = Number(rawId);
    await dbRef().collection('watchlists').updateOne(
      { chat_id: ctx.chat.id },
      { $pull: { titles: { tmdb_id: tmdbId, media_type: mediaType } } },
    );
    await safeAnswerCbQuery(ctx, { text: 'Removed from watchlist' });
    return sendWatchlistCard(ctx);
  });

  bot.command('add', async (ctx) => {
    const query = String(ctx.match || '').trim();
    if (!query) return ctx.reply('Usage: /add Movie or series title');
    let results;
    try {
      results = await tmdbClient.search(query);
    } catch (error) {
      console.error('[add]', error?.message || error);
      return ctx.reply(`Could not reach TMDB right now for <code>${escapeHtml(query)}</code>. Please try again shortly.`, { parse_mode: 'HTML' });
    }
    if (!results.length) return ctx.reply('No matching movie or series found.');
    const item = results[0];
    const mediaType = item.media_type === 'tv' ? 'tv' : 'movie';
    const title = item.title || item.name;
    await dbRef().collection('watchlists').updateOne(
      { chat_id: ctx.chat.id },
      {
        $set: { active: true, updated_at: new Date() },
        $setOnInsert: { user_id: ctx.from.id, preferred_regions: [], created_at: new Date() },
        $addToSet: { titles: { tmdb_id: item.id, media_type: mediaType, title } },
      },
      { upsert: true },
    );
    await ctx.reply(
      `Added <b>${escapeHtml(title)}</b> to your watchlist.\n\n${formatTipFooter(pickTip('watchlist', item.id))}`,
      { parse_mode: 'HTML' },
    );
    deferWork(scanTmdbTitle(item, mediaType, { bot, notify: true }));
  });

  bot.command('remove', async (ctx) => {
    const query = String(ctx.match || '').trim().toLowerCase();
    if (!query) return ctx.reply('Usage: /remove title');
    const result = await dbRef().collection('watchlists').updateOne(
      { chat_id: ctx.chat.id },
      { $pull: { titles: { title: { $regex: query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } } } },
    );
    await ctx.reply(result.modifiedCount ? 'Removed matching title from your watchlist.' : 'No matching watchlist title found.');
  });

  bot.command('watchlist', sendWatchlistCard);
  bot.command('prefs', (ctx) => sendPrefsCard(ctx, false));

  bot.callbackQuery('prefs:toggle_realtime', async (ctx) => {
    const db = dbRef();
    const doc = (await db.collection('watchlists').findOne({ chat_id: ctx.chat.id })) || {};
    const next = !(doc.realtime_enabled !== false && doc.active !== false);
    await db.collection('watchlists').updateOne(
      { chat_id: ctx.chat.id },
      { $set: { active: true, realtime_enabled: next, updated_at: new Date() }, $setOnInsert: { titles: [], user_id: ctx.from.id, created_at: new Date() } },
      { upsert: true },
    );
    await safeAnswerCbQuery(ctx, { text: `Realtime alerts ${next ? 'ON' : 'OFF'}` });
    return sendPrefsCard(ctx, true);
  });

  bot.callbackQuery('prefs:toggle_digest', async (ctx) => {
    const db = dbRef();
    const doc = (await db.collection('watchlists').findOne({ chat_id: ctx.chat.id })) || {};
    const next = !(doc.daily_digest_enabled !== false && doc.active !== false);
    await db.collection('watchlists').updateOne(
      { chat_id: ctx.chat.id },
      { $set: { active: true, daily_digest_enabled: next, updated_at: new Date() }, $setOnInsert: { titles: [], user_id: ctx.from.id, created_at: new Date() } },
      { upsert: true },
    );
    await safeAnswerCbQuery(ctx, { text: `Daily digest ${next ? 'ON' : 'OFF'}` });
    return sendPrefsCard(ctx, true);
  });

  bot.callbackQuery('prefs:toggle_region', async (ctx) => {
    const db = dbRef();
    const doc = (await db.collection('watchlists').findOne({ chat_id: ctx.chat.id })) || {};
    const indiaOnly = Array.isArray(doc.preferred_regions) && doc.preferred_regions.length === 1 && doc.preferred_regions[0] === 'IN';
    const nextRegions = indiaOnly ? [] : ['IN'];
    await db.collection('watchlists').updateOne(
      { chat_id: ctx.chat.id },
      { $set: { active: true, preferred_regions: nextRegions, updated_at: new Date() }, $setOnInsert: { titles: [], user_id: ctx.from.id, created_at: new Date() } },
      { upsert: true },
    );
    await safeAnswerCbQuery(ctx, { text: nextRegions.length ? 'Region focus: India (IN)' : 'Region focus: India + Global' });
    return sendPrefsCard(ctx, true);
  });

  bot.callbackQuery('menu:home', async (ctx) => {
    await safeAnswerCbQuery(ctx);
    return safeEditMessageText(
      ctx,
      `<b>${escapeHtml(config.botName)} - Menu</b>\n\n<i>Select an action below or send <code>/check TITLE</code>.</i>\n\n<b>${escapeHtml(FOOTER)}</b>`,
      { parse_mode: 'HTML', reply_markup: mainMenuKeyboard() },
    );
  });
  bot.callbackQuery('menu:trending', async (ctx) => { await safeAnswerCbQuery(ctx); return sendTrendingFeed(ctx); });
  bot.callbackQuery('menu:upcoming', async (ctx) => { await safeAnswerCbQuery(ctx); return sendUpcomingFeed(ctx); });
  bot.callbackQuery('menu:today', async (ctx) => { await safeAnswerCbQuery(ctx); return sendChanges(ctx, { detected_at: { $gte: dateWindow(1) } }, '<b>OTT RADAR - Last 24 Hours</b>', 'today'); });
  bot.callbackQuery('menu:week', async (ctx) => { await safeAnswerCbQuery(ctx); return sendChanges(ctx, { detected_at: { $gte: dateWindow(7) } }, '<b>OTT RADAR - Last 7 Days</b>', 'today'); });
  bot.callbackQuery('menu:in', async (ctx) => { await safeAnswerCbQuery(ctx); return sendChanges(ctx, { region: /^IN/i, detected_at: { $gte: dateWindow(7) } }, '<b>OTT RADAR - India (IN) Updates</b>', 'today'); });
  bot.callbackQuery('menu:watchlist', async (ctx) => { await safeAnswerCbQuery(ctx); return sendWatchlistCard(ctx); });
  bot.callbackQuery('menu:prefs', async (ctx) => { await safeAnswerCbQuery(ctx); return sendPrefsCard(ctx, false); });
  bot.callbackQuery('menu:status', async (ctx) => { await safeAnswerCbQuery(ctx); return sendStatusCard(ctx); });
  bot.callbackQuery('menu:help', async (ctx) => {
    await safeAnswerCbQuery(ctx);
    return ctx.reply(buildUserHelpText({ admin: isAdmin(ctx.from?.id) }), { parse_mode: 'HTML', disable_web_page_preview: true });
  });

  async function submitEvidence(ctx, evidenceType) {
    const fields = parseFields(ctx.match || '');
    if (fields.length !== 5) {
      const command = evidenceType === 'new_dub' ? '/reportdub TITLE | PLATFORM | REGION | LANGUAGE | EVIDENCE_URL' : '/reportextended TITLE | PLATFORM | REGION | VERSION | EVIDENCE_URL';
      return ctx.reply(`Usage: ${command}`);
    }
    const [title, platform, region, detail, url] = fields;
    let parsed;
    try { parsed = new URL(url); } catch { return ctx.reply('Please provide a valid evidence URL.'); }
    if (!['http:', 'https:'].includes(parsed.protocol)) return ctx.reply('Evidence URL must use HTTPS or HTTP.');
    const evidence = {
      evidence_type: evidenceType,
      title,
      platform,
      region: region.toUpperCase(),
      language: evidenceType === 'new_dub' ? detail : null,
      version: evidenceType === 'extended_cut' ? detail : null,
      source_url: parsed.toString(),
      submitted_by: ctx.from.id,
      submitted_at: new Date(),
      created_at: new Date(),
      status: 'pending',
    };
    const result = await dbRef().collection('source_evidence').insertOne(evidence);
    await ctx.reply(
      `Evidence submitted for admin review.\nReference: <code>${result.insertedId}</code>\n\n${formatTipFooter(pickTip('evidence', 0))}`,
      { parse_mode: 'HTML' },
    );
  }

  bot.command('reportdub', (ctx) => submitEvidence(ctx, 'new_dub'));
  bot.command('reportextended', (ctx) => submitEvidence(ctx, 'extended_cut'));

  bot.command('scan', async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply('This command is available to administrators only.');
    const progress = await startRadarProgress(ctx, { mode: 'scan', query: 'Full Catalogue Sync' });
    deferWork((async () => {
      try {
        const stats = await runCatalogSyncFn(bot, {
          onProgress: (idx) => progress.step(idx, { minGapMs: 500 }),
        });
        const secs = stats.durationMs ? `${(stats.durationMs / 1000).toFixed(1)}s` : 'done';
        const text = [
          '<b>Catalogue Sync Finished (Admin Only)</b>',
          '',
          `<b>Status:</b> ${escapeHtml(stats.status)} (${secs})`,
          `<b>TMDB Trending:</b> ${stats.tmdbScanned} scanned`,
          `<b>India/Regional OTT Discover:</b> ${stats.discoverScanned} scanned`,
          `<b>Subscriber Watchlists:</b> ${stats.watchlistScanned} scanned`,
          `<b>Changes Detected:</b> ${stats.changesDetected || 0}`,
          `<b>Watchmode Catalog:</b> ${stats.watchmodeScanned} scanned`,
          '',
          formatTipFooter(pickTip('status', 0)),
        ].join('\n');
        await progress.replace(text);
      } catch (err) {
        const errText = `Catalogue sync failed: ${escapeHtml(err?.message || 'Unknown error')}`;
        await progress.replace(errText);
      }
    })());
  });

  bot.command('broadcast', async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply('This command is available to administrators only.');
    const rawMsg = String(ctx.match || '').trim();
    if (!rawMsg) return ctx.reply('Usage: /broadcast Your message here');
    const html = formatAnnouncement(rawMsg);
    const db = dbRef();
    const subscribers = await db.collection('watchlists').find({ active: { $ne: false } }, { projection: { chat_id: 1, user_id: 1 } }).toArray();
    let delivered = 0;
    let blocked = 0;
    let failed = 0;
    for (const sub of subscribers) {
      try {
        await bot.api.sendMessage(sub.chat_id, html, { parse_mode: 'HTML', disable_web_page_preview: true });
        delivered += 1;
      } catch (err) {
        if (err?.error_code === 403) {
          blocked += 1;
          await db.collection('watchlists').updateOne({ chat_id: sub.chat_id }, { $set: { active: false, last_error: 'blocked_by_user' } });
        } else {
          failed += 1;
        }
      }
    }
    return ctx.reply(
      `<b>Broadcast Summary (Admin Only)</b>\n\n<b>Sent to:</b> ${delivered}\n<b>Blocked / deactivated:</b> ${blocked}\n<b>Failed:</b> ${failed}\n\n<b>${escapeHtml(FOOTER)}</b>`,
      { parse_mode: 'HTML' },
    );
  });

  bot.command('review', async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply('This command is available to administrators only.');
    const pending = await dbRef().collection('source_evidence').find({ status: 'pending' }).sort({ created_at: 1 }).limit(10).toArray();
    if (!pending.length) return ctx.reply('No pending evidence reports.');
    const lines = pending.map((item) => `<code>${item._id}</code> · ${escapeHtml(item.evidence_type)}\n${escapeHtml(item.title)} · ${escapeHtml(item.platform)} · ${escapeHtml(item.region)}\n${escapeHtml(item.language || item.version || '')}\n<a href="${escapeHtml(item.source_url)}">Evidence link</a>`);
    await ctx.reply(`<b>Pending Evidence</b>\n\n${lines.join('\n\n')}`, { parse_mode: 'HTML', disable_web_page_preview: true });
  });

  bot.command('approve', async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply('This command is available to administrators only.');
    const id = String(ctx.match || '').trim();
    if (!safeObjectId(id)) return ctx.reply('Usage: /approve EVIDENCE_ID');
    const db = dbRef();
    const evidence = await db.collection('source_evidence').findOne({ _id: new ObjectId(id), status: 'pending' });
    if (!evidence) return ctx.reply('Pending evidence not found.');
    const change = await recordChange({
      change_type: evidence.evidence_type,
      title_id: `reported:${id}`,
      title: evidence.title,
      platform: evidence.platform,
      region: evidence.region,
      language: evidence.language,
      version: evidence.version,
      source: 'admin_verified_evidence',
      source_url: evidence.source_url,
      confidence: 'confirmed',
      notes: `Approved by admin ${ctx.from.id}.`,
    });
    await db.collection('source_evidence').updateOne({ _id: evidence._id }, {
      $set: { status: 'approved', reviewed_by: ctx.from.id, reviewed_at: new Date() },
    });
    if (change) await notifyRealtimeFn(bot, change);
    await ctx.reply(change ? 'Evidence approved and alert published.' : 'Evidence approved; matching alert already existed.');
  });

  bot.command('reject', async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply('This command is available to administrators only.');
    const id = String(ctx.match || '').trim();
    if (!safeObjectId(id)) return ctx.reply('Usage: /reject EVIDENCE_ID');
    const result = await dbRef().collection('source_evidence').updateOne(
      { _id: new ObjectId(id), status: 'pending' },
      { $set: { status: 'rejected', reviewed_by: ctx.from.id, reviewed_at: new Date() } },
    );
    await ctx.reply(result.modifiedCount ? 'Evidence rejected.' : 'Pending evidence not found.');
  });

  // Allow plain movie/series title text in private chat as an instant /check lookup.
  bot.on('message:text', async (ctx, next) => {
    if (ctx.chat?.type !== 'private') return next();
    const text = String(ctx.message?.text || '').trim();
    if (!text || text.startsWith('/') || /^https?:\/\//i.test(text) || text.length > 80) return next();
    return handleCheckQuery(ctx, text);
  });

  bot.catch((error) => console.error('[telegram]', error.error || error));
  return bot;
}
