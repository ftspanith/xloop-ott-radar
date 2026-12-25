import { MongoClient } from 'mongodb';
import { config } from './config.js';

let client;
let database;

export async function connectDatabase() {
  if (database) return database;
  if (!config.mongoUri) throw new Error('MONGODB_URI is not configured.');
  client = new MongoClient(config.mongoUri, {
    serverSelectionTimeoutMS: 10000,
    maxPoolSize: 10,
    appName: 'Xloop-OTT-RADAR',
  });
  await client.connect();
  await client.db('admin').command({ ping: 1 });
  database = client.db('ott_radar');

  await Promise.all([
    database.collection('titles').createIndex({ canonical_key: 1 }),
    database.collection('titles').createIndex({ tmdb_id: 1, media_type: 1 }),
    database.collection('availability').createIndex({ snapshot_key: 1 }),
    database.collection('availability').createIndex({ title_id: 1, region: 1, is_current: 1 }),
    database.collection('availability').createIndex({ platform: 1, region: 1, is_current: 1 }),
    database.collection('changes').createIndex({ change_key: 1 }),
    database.collection('changes').createIndex({ detected_at: -1 }),
    database.collection('changes').createIndex({ change_type: 1, detected_at: -1 }),
    database.collection('changes').createIndex({ region: 1, platform: 1, detected_at: -1 }),
    database.collection('watchlists').createIndex({ chat_id: 1 }),
    database.collection('source_runs').createIndex({ source: 1, started_at: -1 }),
    database.collection('source_evidence').createIndex({ status: 1, created_at: -1 }),
    database.collection('ingestion_state').createIndex({ key: 1 }),
  ]);
  return database;
}

export function getDatabase() {
  if (!database) throw new Error('Database has not been connected.');
  return database;
}

export async function closeDatabase() {
  if (client) await client.close();
  client = undefined;
  database = undefined;
}
