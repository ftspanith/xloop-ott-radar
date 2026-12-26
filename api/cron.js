import { config } from '../src/config.js';
import { connectDatabase } from '../src/db.js';
import { createBot } from '../src/bot.js';
import { runCatalogSync } from '../src/services/catalog-sync.js';
import { configureDnsOrder, safeSecretMatch } from '../src/http-helpers.js';

configureDnsOrder();

export function createCronHandler({
  connectDb = connectDatabase,
  makeBot = createBot,
  syncCatalog = runCatalogSync,
  cronSecret = config.cronSecret || config.webhookSecret,
} = {}) {
  return async function handleCron(req, res) {
    res.setHeader('content-type', 'application/json');
    res.setHeader('cache-control', 'no-store');

    const expected = cronSecret || config.cronSecret || config.webhookSecret;
    const authHeader = String(req.headers?.authorization || '').replace(/^Bearer\s+/i, '').trim();
    const headerSecret = String(req.headers?.['x-cron-secret'] || req.headers?.['x-telegram-bot-api-secret-token'] || authHeader || '');
    if (expected && !safeSecretMatch(headerSecret, expected)) {
      res.statusCode = 401;
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
      return;
    }

    try {
      await connectDb();
      const bot = makeBot();
      const result = await syncCatalog(bot);
      res.statusCode = 200;
      res.end(JSON.stringify({ ok: true, result }));
    } catch (error) {
      res.statusCode = 500;
      res.end(JSON.stringify({ ok: false, error: error.message }));
    }
  };
}

export default createCronHandler();
