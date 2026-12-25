import { connectDatabase } from '../src/db.js';
import { config } from '../src/config.js';

export default async function handler(_req, res) {
  try {
    const db = await connectDatabase();
    const [titles, changes, subscribers] = await Promise.all([
      db.collection('titles').countDocuments(),
      db.collection('changes').countDocuments(),
      db.collection('watchlists').countDocuments({ active: { $ne: false } }),
    ]);
    res.statusCode = 200;
    res.setHeader('content-type', 'application/json');
    res.setHeader('cache-control', 'no-store');
    res.end(JSON.stringify({
      status: 'ok',
      service: 'xloop-ott-radar',
      database: config.mongoDatabase,
      counts: { titles, changes, subscribers },
    }));
  } catch (error) {
    res.statusCode = 503;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ status: 'degraded', error: error.message }));
  }
}
