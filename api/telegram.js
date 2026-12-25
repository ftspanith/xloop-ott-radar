import { config } from '../src/config.js';
import { connectDatabase } from '../src/db.js';
import { createBot } from '../src/bot.js';
import { readJsonBody, retryTelegramCall, safeSecretMatch, isTransientTelegramError } from '../src/http-helpers.js';

let botPromise = null;

async function getBotRuntime() {
  if (!botPromise) {
    botPromise = (async () => {
      await connectDatabase();
      const bot = createBot();
      try {
        bot.botInfo = await retryTelegramCall(() => bot.api.getMe(), { attempts: 3, delayMs: 600 });
      } catch (error) {
        if (!isTransientTelegramError(error)) throw error;
      }
      return bot;
    })();
  }
  try {
    return await botPromise;
  } catch (error) {
    botPromise = null;
    throw error;
  }
}

export function createWebhookHandler({ getRuntime = getBotRuntime, webhookSecret = config.webhookSecret } = {}) {
  return async function handler(req, res) {
    if (req.method === 'GET') {
      res.statusCode = 200;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ status: 'ok', service: 'xloop-ott-radar', mode: 'vercel-webhook' }));
      return;
    }
    if (req.method !== 'POST') {
      res.statusCode = 405;
      res.end('Method not allowed');
      return;
    }
    const activeSecret = webhookSecret || config.webhookSecret;
    if (activeSecret && !safeSecretMatch(req.headers?.['x-telegram-bot-api-secret-token'], activeSecret)) {
      res.statusCode = 401;
      res.end('Unauthorized');
      return;
    }
    try {
      const update = await readJsonBody(req);
      const bot = await getRuntime();
      await bot.handleUpdate(update);
      res.statusCode = 200;
      res.setHeader('content-type', 'text/plain');
      res.end('OK');
    } catch (error) {
      res.statusCode = Number(error?.statusCode) || 500;
      res.end(res.statusCode === 500 ? 'Webhook processing failed' : error.message);
    }
  };
}

export default createWebhookHandler();
