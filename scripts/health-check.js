import 'dotenv/config';
import { MongoClient } from 'mongodb';

const uri = process.env.MONGODB_URI;
const dbName = process.env.MONGODB_DATABASE || 'ott_radar';
if (!uri) {
  console.error('MONGODB_URI is missing.');
  process.exit(1);
}
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000, appName: 'Xloop-OTT-RADAR-health' });
try {
  await client.connect();
  await client.db('admin').command({ ping: 1 });
  const collections = await client.db(dbName).listCollections({}, { nameOnly: true }).toArray();
  console.log(JSON.stringify({ ok: true, database: dbName, collections: collections.map((item) => item.name) }, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await client.close();
}
