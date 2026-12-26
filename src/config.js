import 'dotenv/config';

export const FOOTER = 'Powered by @Janigaduu';
export const ADMIN_BYLINE = 'From admin @Janigaduu';

function list(value) {
  return String(value || '').split(',').map((part) => part.trim()).filter(Boolean);
}

function normalizeUrl(raw) {
  const value = String(raw || '').trim().replace(/\/+$/, '');
  if (!value) return '';
  try {
    const parsed = new URL(value);
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.href.replace(/\/+$/, '') : '';
  } catch {
    return '';
  }
}

export const config = {
  botName: process.env.BOT_NAME || 'Xloop OTT RADAR',
  telegramToken: (process.env.TELEGRAM_BOT_TOKEN || process.env.BOT_TOKEN || '').trim(),
  adminIds: new Set(list(process.env.ADMIN_TELEGRAM_IDS || process.env.BOT_ADMIN_IDS).map((value) => Number(value)).filter(Number.isSafeInteger)),
  mongoUri: (process.env.MONGODB_URI || '').trim(),
  mongoDatabase: (process.env.MONGODB_DATABASE || 'ott_radar').trim() || 'ott_radar',
  tmdbToken: (process.env.TMDB_READ_ACCESS_TOKEN || '').trim(),
  tmdbApiKey: (process.env.TMDB_API_KEY || '').trim(),
  omdbApiKey: (process.env.OMDB_API_KEY || '').trim(),
  watchmodeKey: (process.env.WATCHMODE_API_KEY || '').trim(),
  watchmodeRegions: list(process.env.WATCHMODE_REGIONS || 'IN,US,GB').map((code) => code.toUpperCase()),
  watchmodePaidFeatures: String(process.env.WATCHMODE_PAID_FEATURES || 'false').toLowerCase() === 'true',
  watchmodeDiscoveryScan: String(process.env.WATCHMODE_DISCOVERY_SCAN || 'false').toLowerCase() === 'true',
  watchmodeChangeMaxPages: Math.max(1, Number(process.env.WATCHMODE_CHANGE_MAX_PAGES || 5)),
  watchmodeChangeMaxTitles: Math.max(1, Number(process.env.WATCHMODE_CHANGE_MAX_TITLES || 40)),
  watchmodePagesPerRegion: Math.max(1, Number(process.env.WATCHMODE_PAGES_PER_REGION || 1)),
  watchmodeMaxTitlesPerRegion: Math.max(1, Number(process.env.WATCHMODE_MAX_TITLES_PER_REGION || 20)),
  watchmodeScanIntervalHours: Math.max(1, Number(process.env.WATCHMODE_SCAN_INTERVAL_HOURS || 24)),
  pollIntervalMinutes: Math.max(10, Number(process.env.POLL_INTERVAL_MINUTES || 30)),
  digestHour: Math.min(23, Math.max(0, Number(process.env.DAILY_DIGEST_HOUR || 9))),
  timezone: process.env.BOT_TIMEZONE || 'Asia/Kolkata',
  tmdbTrendingPages: Math.max(1, Number(process.env.TMDB_TRENDING_PAGES || 1)),
  tmdbDiscoverRegions: list(process.env.TMDB_DISCOVER_REGIONS || 'IN').map((code) => code.toUpperCase()),
  tmdbDiscoverLanguages: list(process.env.TMDB_DISCOVER_LANGUAGES || 'te,hi,ta,ml').map((code) => code.toLowerCase()),
  tmdbDiscoverPages: Math.max(1, Number(process.env.TMDB_DISCOVER_PAGES || 1)),
  tmdbSyncConcurrency: Math.max(1, Math.min(6, Number(process.env.TMDB_SYNC_CONCURRENCY || 4))),
  httpTimeoutMs: Math.max(3000, Number(process.env.HTTP_TIMEOUT_MS || 15000)),
  port: Math.max(0, Number(process.env.PORT || 0) || 0),
  hybridCollectorOnly: String(process.env.HYBRID_COLLECTOR_ONLY || 'false').toLowerCase() === 'true'
    || String(process.env.HYBRID_COLLECTOR_ONLY || '') === '1',
  webhookUrl: normalizeUrl(process.env.TELEGRAM_WEBHOOK_URL),
  webhookSecret: (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim(),
  cronSecret: (process.env.CRON_SECRET || '').trim(),
  xloopSiteUrl: normalizeUrl(process.env.XLOOP_SITE_URL || 'https://xloop-rose.vercel.app'),
};

export function validateConfig({ requireBotToken = true } = {}) {
  const missing = [];
  if (requireBotToken && !config.telegramToken) missing.push('TELEGRAM_BOT_TOKEN');
  if (!config.mongoUri) missing.push('MONGODB_URI');
  if (!config.tmdbToken && !config.tmdbApiKey) missing.push('TMDB_READ_ACCESS_TOKEN (or TMDB_API_KEY)');
  if (config.mongoDatabase !== 'ott_radar') {
    throw new Error('MONGODB_DATABASE must be ott_radar to keep XLOOP data isolated.');
  }
  if (missing.length) throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
}
