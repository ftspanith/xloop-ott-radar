import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { config, validateConfig, FOOTER, ADMIN_BYLINE } from '../src/config.js';
import { formatAvailabilityReport } from '../src/utils/format.js';
import { formatAnnouncement, pickTip } from '../src/services/branding.js';
import { reconcileOffers } from '../src/services/catalog-sync.js';
import { createBot, buildUserHelpText, PUBLIC_COMMANDS, ADMIN_ONLY_COMMANDS } from '../src/bot.js';
import { createTmdbClient } from '../src/sources/tmdb.js';
import { createRequestHandler } from '../src/server.js';
import { createWebhookHandler } from '../api/telegram.js';
import { retryTelegramCall, isTransientTelegramError, safeSecretMatch } from '../src/http-helpers.js';

function createInMemoryRadarDb(initial = {}) {
  const stores = new Map(
    Object.entries(initial).map(([k, v]) => [k, v.map((row) => ({ ...row }))]),
  );
  const col = (name) => {
    if (!stores.has(name)) stores.set(name, []);
    return stores.get(name);
  };
  const matches = (doc, filter = {}) => {
    for (const [k, exp] of Object.entries(filter)) {
      if (k === '$or') {
        if (!exp.some((branch) => matches(doc, branch))) return false;
        continue;
      }
      const val = doc[k];
      if (exp && typeof exp === 'object' && !(exp instanceof RegExp) && !(exp instanceof Date)) {
        if ('$ne' in exp && val === exp.$ne) return false;
        if ('$gte' in exp && !(val >= exp.$gte)) return false;
        continue;
      }
      if (exp instanceof RegExp) {
        if (!exp.test(String(val || ''))) return false;
        continue;
      }
      if (val !== exp) return false;
    }
    return true;
  };
  return {
    stores,
    collection(name) {
      return {
        async findOne(filter = {}) {
          return col(name).find((d) => matches(d, filter)) || null;
        },
        find(filter = {}) {
          let rows = col(name).filter((d) => matches(d, filter));
          return {
            sort() { return this; },
            limit(n) { rows = rows.slice(0, n); return this; },
            async toArray() { return rows.map((r) => ({ ...r })); },
          };
        },
        async insertOne(doc) {
          const insertedId = `${col(name).length + 1}`.padStart(24, 'a');
          col(name).push({ _id: insertedId, ...doc });
          return { insertedId };
        },
        async updateOne(filter = {}, update = {}, opts = {}) {
          let idx = col(name).findIndex((d) => matches(d, filter));
          if (idx === -1) {
            if (!opts.upsert) return { matchedCount: 0, modifiedCount: 0 };
            const doc = { ...filter, ...(update.$setOnInsert || {}) };
            col(name).push(doc);
            idx = col(name).length - 1;
          }
          for (const [key, val] of Object.entries(update.$set || {})) {
            if (key.includes('.')) {
              const parts = key.split('.');
              let cur = col(name)[idx];
              for (let p = 0; p < parts.length - 1; p += 1) {
                if (!cur[parts[p]] || typeof cur[parts[p]] !== 'object') cur[parts[p]] = {};
                cur = cur[parts[p]];
              }
              cur[parts[parts.length - 1]] = val;
            } else {
              col(name)[idx][key] = val;
            }
          }
          if (update.$addToSet) {
            for (const [field, val] of Object.entries(update.$addToSet)) {
              if (!Array.isArray(col(name)[idx][field])) col(name)[idx][field] = [];
              if (!col(name)[idx][field].some((x) => JSON.stringify(x) === JSON.stringify(val))) {
                col(name)[idx][field].push(val);
              }
            }
          }
          return { matchedCount: 1, modifiedCount: 1 };
        },
        async countDocuments(filter = {}) {
          return col(name).filter((d) => matches(d, filter)).length;
        },
      };
    },
  };
}

test('config supports TMDB_API_KEY fallback and keeps ott_radar isolation', () => {
  assert.equal(FOOTER, 'Powered by @Janigaduu');
  assert.equal(ADMIN_BYLINE, 'From admin @Janigaduu');
  assert.equal(config.mongoDatabase, 'ott_radar');
  assert.doesNotThrow(() => validateConfig());
});

test('formatAvailabilityReport and formatAnnouncement use clean zero-emoji UI with separated footer', () => {
  const html = formatAvailabilityReport({
    item: {
      id: 155,
      title: 'The Dark Knight',
      original_title: 'The Dark Knight',
      release_date: '2008-07-18',
      vote_average: 8.5,
      runtime: 152,
      original_language: 'en',
      genres: [{ name: 'Action' }, { name: 'Drama' }],
    },
    mediaType: 'movie',
    externalIds: { imdb_id: 'tt0468569' },
    providersByRegion: {
      IN: {
        link: 'https://www.justwatch.com/in/movie/the-dark-knight',
        flatrate: [{ provider_name: 'Netflix' }, { provider_name: 'JioHotstar' }],
        rent: [{ provider_name: 'Apple TV' }],
      },
    },
    regions: ['IN', 'US'],
  });
  assert.ok(html.includes('<b>The Dark Knight (2008)</b>'));
  assert.ok(html.includes('<b>[ IN ]</b>'));
  assert.ok(html.includes('<b>Stream:</b> Netflix, JioHotstar'));
  assert.ok(html.includes('<b>Rent:</b> Apple TV'));
  assert.ok(html.includes('</blockquote>\n<b>Powered by @Janigaduu</b>'));
  assert.equal(html.includes('<b>Powered by @Janigaduu</b></blockquote>'), false);
  assert.equal(/[\u{1F300}-\u{1FAFF}]/u.test(html), false);

  const announcement = formatAnnouncement('New India OTT filters are live!');
  assert.ok(announcement.includes('<b>Announcement</b>'));
  assert.ok(announcement.includes('</blockquote>\n<b>From admin @Janigaduu</b>'));
  assert.ok(pickTip('check', 0).length > 10);
});

test('reconcileOffers establishes clean baseline on first scan and invokes notify callback on subsequent additions and removals', async () => {
  const db = createInMemoryRadarDb({
    titles: [{
      canonical_key: 'movie:kalki:2024',
      title: 'Kalki',
      media_type: 'movie',
      tmdb_id: 999,
      source_baselines: {},
    }],
  });
  const title = {
    title_id: 'movie:999',
    canonical_key: 'movie:kalki:2024',
    title: 'Kalki',
    original_title: 'Kalki',
    media_type: 'movie',
    year: 2024,
    tmdb_id: 999,
    imdb_id: null,
    poster_path: '/p.jpg',
    poster_url: 'https://image.tmdb.org/t/p/w500/p.jpg',
  };

  const notifications = [];
  const recorded = [];
  const recordChangeFn = async (input) => {
    recorded.push(input);
    return { _id: `chg-${recorded.length}`, ...input };
  };

  // 1. Baseline snapshot -> records availability quietly without triggering real-time alerts.
  await reconcileOffers(title, [
    { region: 'IN', platform: 'Netflix', platform_id: '8', offer_type: 'flatrate', availability_url: 'https://www.justwatch.com/in/movie/kalki' },
  ], {
    source: 'tmdb',
    dbOverride: db,
    recordChangeFn,
    notify: async (chg) => notifications.push(chg),
  });
  assert.equal(notifications.length, 0);
  assert.equal(db.stores.get('titles')[0].source_baselines.tmdb, true);

  // 2. Subsequent scan: Prime Video added in IN, Netflix removed -> must invoke notify callback for both!
  await reconcileOffers(title, [
    { region: 'IN', platform: 'Amazon Prime Video', platform_id: '119', offer_type: 'flatrate', availability_url: 'https://www.justwatch.com/in/movie/kalki' },
  ], {
    source: 'tmdb',
    dbOverride: db,
    recordChangeFn,
    notify: async (chg) => notifications.push(chg),
  });
  assert.equal(notifications.length, 2);
  assert.equal(notifications[0].platform, 'Amazon Prime Video');
  assert.equal(notifications[0].change_type, 'platform_transfer');
  assert.equal(notifications[1].platform, 'Netflix');
  assert.equal(notifications[1].change_type, 'catalogue_removal');
});

test('role separation, instant /check, HTTP health, webhook secret verification, and retry helpers work cleanly', async () => {
  const publicNames = new Set(PUBLIC_COMMANDS.map((c) => c.command));
  for (const adminCmd of ADMIN_ONLY_COMMANDS) {
    assert.equal(publicNames.has(adminCmd.command), false);
  }
  const userHelp = buildUserHelpText({ admin: false });
  const adminHelp = buildUserHelpText({ admin: true });
  assert.equal(userHelp.includes('/scan'), false);
  assert.equal(userHelp.includes('/broadcast'), false);
  assert.ok(adminHelp.includes('/scan'));
  assert.ok(adminHelp.includes('/broadcast'));
  assert.ok(userHelp.includes('</blockquote>\n<b>Powered by @Janigaduu</b>'));

  // Bot handleUpdate with mocked Telegram API + TMDB
  const db = createInMemoryRadarDb({
    titles: [{ title: 'Salaar', tmdb_id: 1 }],
    watchlists: [{ chat_id: 500, active: true, titles: [] }],
  });
  const apiCalls = [];
  const bot = createBot({
    dbOverride: db,
    tmdbClient: {
      async search() {
        return [{ id: 101, media_type: 'movie', title: 'Salaar', release_date: '2023-12-22', vote_average: 7.4 }];
      },
      async details() {
        return { id: 101, title: 'Salaar', release_date: '2023-12-22', vote_average: 7.4, runtime: 175, original_language: 'te', genres: [{ name: 'Action' }] };
      },
      async externalIds() { return { imdb_id: 'tt13927994' }; },
      async watchProviders() {
        return {
          results: {
            IN: { link: 'https://www.justwatch.com/in/movie/salaar', flatrate: [{ provider_name: 'Netflix' }, { provider_name: 'JioHotstar' }] },
          },
        };
      },
    },
  });
  bot.botInfo = { id: 99, is_bot: true, first_name: 'Xloop OTT RADAR', username: 'XloopOTTRadarBot' };
  bot.api.config.use(async (_prev, method, payload) => {
    apiCalls.push({ method, payload });
    return { ok: true, result: { message_id: apiCalls.length, chat: { id: payload.chat_id } } };
  });

  await bot.handleUpdate({
    update_id: 1,
    message: {
      message_id: 10,
      date: 1700000000,
      chat: { id: 500, type: 'private' },
      from: { id: 500, is_bot: false, first_name: 'Tester' },
      text: '/check Salaar',
      entities: [{ offset: 0, length: 6, type: 'bot_command' }],
    },
  });
  assert.ok(apiCalls.some((c) => (c.method === 'sendMessage' || c.method === 'sendPhoto')
    && String(c.payload.text || c.payload.caption || '').includes('Netflix, JioHotstar')));

  // Non-admin /scan must be blocked
  const beforeLen = apiCalls.length;
  await bot.handleUpdate({
    update_id: 2,
    message: {
      message_id: 11,
      date: 1700000001,
      chat: { id: 500, type: 'private' },
      from: { id: 500, is_bot: false, first_name: 'Tester' },
      text: '/scan',
      entities: [{ offset: 0, length: 5, type: 'bot_command' }],
    },
  });
  assert.ok(apiCalls.slice(beforeLen).some((c) => String(c.payload.text || '').includes('administrators only')));

  // HTTP /health & webhook auth checks
  const handler = createRequestHandler({ bot, dbOverride: db, webhookSecret: 'sec123', webhookEnabled: true });
  let statusCode = 0;
  let body = '';
  await handler({ method: 'GET', url: '/health', headers: {} }, {
    setHeader() {},
    set statusCode(v) { statusCode = v; },
    get statusCode() { return statusCode; },
    end(v) { body = v; },
  });
  assert.equal(statusCode, 200);
  const parsed = JSON.parse(body);
  assert.equal(parsed.status, 'ok');
  assert.equal(parsed.counts.titles, 1);

  let whStatus = 0;
  const whBg = [];
  const whHandler = createWebhookHandler({
    getRuntime: async () => bot,
    webhookSecret: 'sec123',
    scheduleBackground: (p) => whBg.push(p),
  });
  await whHandler({ method: 'POST', url: '/api/telegram', headers: { 'x-telegram-bot-api-secret-token': 'wrong' }, body: {} }, {
    set statusCode(v) { whStatus = v; },
    end() {},
  });
  assert.equal(whStatus, 401);

  // Webhook acknowledges immediately via waitUntil/scheduleBackground and absorbs internal BotError without returning 500.
  let errWhStatus = 0;
  const errBg = [];
  const errWhHandler = createWebhookHandler({
    getRuntime: async () => ({ async handleUpdate() { throw new Error('Simulated BotError'); } }),
    webhookSecret: 'sec123',
    scheduleBackground: (p) => errBg.push(p),
  });
  await errWhHandler({ method: 'POST', url: '/api/telegram', headers: { 'x-telegram-bot-api-secret-token': 'sec123' }, body: { update_id: 99 } }, {
    setHeader() {},
    set statusCode(v) { errWhStatus = v; },
    end() {},
  });
  assert.equal(errWhStatus, 200);
  await Promise.all(errBg);

  // TMDB client automatically retries transient ECONNRESET failures.
  let tmdbCalls = 0;
  const retryTmdb = createTmdbClient({
    retryAttempts: 3,
    retryDelayMs: 1,
    fetchImpl: async () => {
      tmdbCalls += 1;
      if (tmdbCalls === 1) {
        const netErr = new TypeError('fetch failed');
        netErr.cause = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
        throw netErr;
      }
      return { ok: true, async json() { return { id: 155, title: 'The Dark Knight' }; } };
    },
  });
  const detail = await retryTmdb.details('movie', 155);
  assert.equal(detail.title, 'The Dark Knight');
  assert.equal(tmdbCalls, 2);

  // Stale callback query errors and TMDB outage on /check are handled cleanly without throwing.
  const staleBot = createBot({
    dbOverride: db,
    tmdbClient: {
      async search() { throw new Error('TMDB timeout'); },
      async details() { return {}; },
      async externalIds() { return {}; },
      async watchProviders() { return { results: {} }; },
    },
  });
  staleBot.botInfo = { id: 99, is_bot: true, first_name: 'Xloop OTT RADAR', username: 'XloopOTTRadarBot' };
  const fallbackReplies = [];
  staleBot.api.config.use(async (_prev, method, payload) => {
    if (method === 'answerCallbackQuery') throw new Error('Bad Request: query is too old');
    fallbackReplies.push({ method, payload });
    return { ok: true, result: { message_id: 1, chat: { id: payload.chat_id } } };
  });
  await staleBot.handleUpdate({
    update_id: 3,
    message: {
      message_id: 12,
      date: 1700000002,
      chat: { id: 500, type: 'private' },
      from: { id: 500, is_bot: false, first_name: 'Tester' },
      text: '/check Kalki',
      entities: [{ offset: 0, length: 6, type: 'bot_command' }],
    },
  });
  assert.ok(fallbackReplies.some((c) => String(c.payload.text || '').includes('Could not reach TMDB')));
  await assert.doesNotReject(() => staleBot.handleUpdate({
    update_id: 4,
    callback_query: {
      id: 'cb-stale',
      from: { id: 500, is_bot: false, first_name: 'Tester' },
      chat_instance: 'c1',
      data: 'menu:status',
      message: { message_id: 20, chat: { id: 500, type: 'private' }, date: 1, text: 'Menu' },
    },
  }));

  assert.equal(safeSecretMatch('abc', 'abc'), true);
  assert.equal(safeSecretMatch('abc', 'abd'), false);
  assert.equal(isTransientTelegramError({ code: 'ECONNRESET' }), true);
  let tries = 0;
  const ok = await retryTelegramCall(async () => {
    tries += 1;
    if (tries < 2) throw Object.assign(new Error('reset'), { code: 'ECONNRESET' });
    return 'done';
  }, { attempts: 3, delayMs: 1 });
  assert.equal(ok, 'done');
});
