import http from 'node:http';
import { config } from './config.js';
import { getDatabase } from './db.js';
import { readJsonBody, safeSecretMatch } from './http-helpers.js';

export function createRequestHandler({
  bot = null,
  dbOverride = null,
  webhookSecret = config.webhookSecret,
  webhookEnabled = Boolean(config.webhookUrl),
} = {}) {
  return async function handleHttpRequest(req, res) {
    const reqUrl = new URL(req.url || '/', 'http://localhost');

    if (req.method === 'GET' && (reqUrl.pathname === '/' || reqUrl.pathname === '/health')) {
      try {
        const db = dbOverride || getDatabase();
        const [titles, changes, subscribers, latest] = await Promise.all([
          db.collection('titles').countDocuments(),
          db.collection('changes').countDocuments(),
          db.collection('watchlists').countDocuments({ active: { $ne: false } }),
          db.collection('source_runs').findOne({ source: 'catalog-sync' }, { sort: { started_at: -1 } }),
        ]);
        res.statusCode = 200;
        res.setHeader('content-type', 'application/json');
        res.setHeader('cache-control', 'no-store');
        res.end(JSON.stringify({
          status: 'ok',
          service: 'xloop-ott-radar',
          database: config.mongoDatabase,
          webhookEnabled,
          collector: latest?.status || 'idle',
          counts: { titles, changes, subscribers },
        }));
      } catch (error) {
        res.statusCode = 503;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ status: 'degraded', error: error.message }));
      }
      return;
    }

    if (reqUrl.pathname === '/telegram') {
      if (req.method === 'GET') {
        res.statusCode = 200;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ status: 'ok', service: 'xloop-ott-radar', mode: webhookEnabled ? 'webhook' : 'polling' }));
        return;
      }
      if (req.method !== 'POST') {
        res.statusCode = 405;
        res.end('Method not allowed');
        return;
      }
      if (!webhookEnabled || !bot) {
        res.statusCode = 503;
        res.end('Webhook handler inactive');
        return;
      }
      if (webhookSecret && !safeSecretMatch(req.headers?.['x-telegram-bot-api-secret-token'], webhookSecret)) {
        res.statusCode = 401;
        res.end('Unauthorized');
        return;
      }
      try {
        const update = await readJsonBody(req);
        await bot.handleUpdate(update);
        res.statusCode = 200;
        res.setHeader('content-type', 'text/plain');
        res.end('OK');
      } catch (error) {
        res.statusCode = Number(error?.statusCode) || 500;
        res.end(error.statusCode === 500 ? 'Webhook error' : error.message);
      }
      return;
    }

    res.statusCode = 404;
    res.end('Not found');
  };
}

export function startHttpServer(options = {}) {
  const port = Number(options.port ?? config.port);
  if (!port) return null;
  const server = http.createServer(createRequestHandler(options));
  server.listen(port, '0.0.0.0', () => {
    console.log(`[http] listening on 0.0.0.0:${port}`);
  });
  return server;
}
