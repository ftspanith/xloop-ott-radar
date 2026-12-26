import { config, validateConfig } from './config.js';
import { connectDatabase, closeDatabase } from './db.js';
import { createBot, syncCommandMenus } from './bot.js';
import { runCatalogSync } from './services/catalog-sync.js';
import { sendDailyDigest, isDigestTime } from './services/digest.js';
import { configureDnsOrder, retryTelegramCall } from './http-helpers.js';
import { startHttpServer } from './server.js';

async function main() {
  configureDnsOrder();
  validateConfig();
  const db = await connectDatabase();
  globalThis.__ottRadarDb = db;
  globalThis.__ottRadarBotName = config.botName;

  const bot = createBot();
  console.log(`[${config.botName}] starting; database=${config.mongoDatabase}; timezone=${config.timezone}`);
  const identity = await retryTelegramCall(() => bot.api.getMe(), { attempts: 4, delayMs: 1000 });
  bot.botInfo = identity;
  console.log(`[telegram] connected as @${identity.username}`);
  await syncCommandMenus(bot).catch((err) => console.warn(`[commands] ${err.message}`));

  const useWebhook = Boolean(config.port && config.webhookUrl);
  const collectorOnly = Boolean(config.hybridCollectorOnly);
  const httpServer = config.port ? startHttpServer({ bot, webhookEnabled: useWebhook }) : null;

  let syncInflight = false;
  const triggerSync = async (label = 'scheduled') => {
    if (syncInflight) return null;
    syncInflight = true;
    try {
      const result = await runCatalogSync(bot);
      console.log(`[collector:${label}]`, result);
      return result;
    } catch (error) {
      console.error(`[collector:${label}]`, error);
      return null;
    } finally {
      syncInflight = false;
    }
  };

  // Start timers immediately so startup/health never blocks on TMDB scans.
  void triggerSync('startup');
  let lastDigestKey = '';
  const collectorTimer = setInterval(() => {
    void triggerSync('interval');
  }, config.pollIntervalMinutes * 60 * 1000);

  const digestTimer = setInterval(async () => {
    try {
      if (!isDigestTime()) return;
      const now = new Date();
      const key = new Intl.DateTimeFormat('en-CA', { timeZone: config.timezone, dateStyle: 'short' }).format(now);
      if (key === lastDigestKey) return;
      lastDigestKey = key;
      console.log('[digest]', await sendDailyDigest(bot));
    } catch (error) {
      console.error('[digest]', error);
    }
  }, 30 * 1000);

  const shutdown = async (signal) => {
    console.log(`[shutdown] ${signal}`);
    clearInterval(collectorTimer);
    clearInterval(digestTimer);
    if (httpServer) await new Promise((resolve) => httpServer.close(resolve));
    await bot.stop().catch(() => {});
    await closeDatabase();
    process.exit(0);
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));

  if (collectorOnly) {
    console.log('[ott-radar] HYBRID_COLLECTOR_ONLY=1 active (scheduler & /health only; Telegram updates handled by Vercel webhook)');
  } else if (useWebhook) {
    const targetUrl = `${config.webhookUrl}/telegram`;
    await retryTelegramCall(
      () => bot.api.setWebhook(targetUrl, {
        ...(config.webhookSecret ? { secret_token: config.webhookSecret } : {}),
        drop_pending_updates: false,
      }),
      { attempts: 4, delayMs: 1000 },
    );
    console.log(`[telegram] webhook active: ${targetUrl}`);
  } else {
    await retryTelegramCall(() => bot.api.deleteWebhook({ drop_pending_updates: false }), { attempts: 3, delayMs: 800 }).catch(() => {});
    await bot.start({ onStart: (info) => console.log(`[telegram] polling started: @${info.username}`) });
  }
}

main().catch((error) => {
  console.error('[fatal]', error);
  process.exitCode = 1;
});
