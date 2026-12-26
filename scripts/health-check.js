import 'dotenv/config';
import { MongoClient } from 'mongodb';
import { config } from '../src/config.js';
import { tmdb } from '../src/sources/tmdb.js';
import { omdb } from '../src/sources/omdb.js';
import { xloopSite } from '../src/sources/xloop-site.js';
import { configureDnsOrder } from '../src/http-helpers.js';

configureDnsOrder();

const report = {
  ok: true,
  database: config.mongoDatabase,
  collections: [],
  counts: {},
  apis: {},
};

if (!config.mongoUri) {
  console.error('MONGODB_URI is missing.');
  process.exit(1);
}

const client = new MongoClient(config.mongoUri, { serverSelectionTimeoutMS: 8000, appName: 'Xloop-OTT-RADAR-health' });
try {
  await client.connect();
  await client.db('admin').command({ ping: 1 });
  const db = client.db(config.mongoDatabase);
  const cols = await db.listCollections({}, { nameOnly: true }).toArray();
  report.collections = cols.map((c) => c.name);
  const [titles, availability, changes, watchlists, sourceRuns] = await Promise.all([
    db.collection('titles').countDocuments(),
    db.collection('availability').countDocuments(),
    db.collection('changes').countDocuments(),
    db.collection('watchlists').countDocuments(),
    db.collection('source_runs').countDocuments(),
  ]);
  report.counts = { titles, availability, changes, watchlists, sourceRuns };
} catch (error) {
  report.ok = false;
  report.mongoError = error.message;
} finally {
  await client.close().catch(() => {});
}

try {
  const tr = await tmdb.trending(1);
  report.apis.tmdb = { ok: true, results: (tr.results || []).length };
} catch (error) {
  report.ok = false;
  report.apis.tmdb = { ok: false, error: error.message };
}

if (omdb.enabled) {
  const o = await omdb.lookup({ imdbId: 'tt0468569' });
  report.apis.omdb = o ? { ok: true, imdbRating: o.imdbRating, posterOk: Boolean(o.posterUrl) } : { ok: false };
} else {
  report.apis.omdb = { configured: false };
}

if (xloopSite.enabled) {
  const x = await xloopSite.findTitle({ title: 'Kalki', year: 2019 });
  report.apis.xloopSite = x ? { ok: true, sampleId: x.id } : { ok: true, matched: false };
} else {
  report.apis.xloopSite = { configured: false };
}

if (config.telegramToken) {
  try {
    const [meRes, whRes] = await Promise.all([
      fetch(`https://api.telegram.org/bot${config.telegramToken}/getMe`).then((r) => r.json()),
      fetch(`https://api.telegram.org/bot${config.telegramToken}/getWebhookInfo`).then((r) => r.json()),
    ]);
    report.apis.telegram = {
      ok: Boolean(meRes?.ok),
      username: meRes?.result?.username || null,
      webhookUrl: whRes?.result?.url || '',
      pending: whRes?.result?.pending_update_count || 0,
      lastError: whRes?.result?.last_error_message || null,
    };
  } catch (error) {
    report.ok = false;
    report.apis.telegram = { ok: false, error: error.message };
  }
}

console.log(JSON.stringify(report, null, 2));
if (!report.ok) process.exitCode = 1;
