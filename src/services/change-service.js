import { getDatabase } from '../db.js';

export async function recordChange(input) {
  const db = getDatabase();
  const idMatch = /^(movie|tv):(\d+)$/.exec(String(input.title_id || ''));
  const tmdbId = Number(input.tmdb_id || idMatch?.[2] || 0) || null;
  const mediaType = input.media_type || idMatch?.[1] || null;
  const titleMetadata = tmdbId
    ? await db.collection('titles').findOne({ tmdb_id: tmdbId, ...(mediaType ? { media_type: mediaType } : {}) })
    : null;
  const metadata = titleMetadata || {};
  const enrichedInput = {
    ...metadata,
    ...input,
    original_title: input.original_title || metadata.original_title || null,
    tmdb_id: tmdbId || metadata.tmdb_id || null,
    imdb_id: input.imdb_id || metadata.imdb_id || null,
    tvdb_id: input.tvdb_id || metadata.tvdb_id || null,
    poster_path: input.poster_path || metadata.poster_path || null,
    poster_url: input.poster_url || metadata.poster_url || (input.poster_path || metadata.poster_path
      ? `https://image.tmdb.org/t/p/w500${input.poster_path || metadata.poster_path}`
      : null),
  };
  const changeKey = [
    enrichedInput.source || 'unknown', enrichedInput.change_type, enrichedInput.title_id,
    enrichedInput.platform_id || enrichedInput.platform, enrichedInput.region || 'GLOBAL',
    enrichedInput.language || '', enrichedInput.version || '', enrichedInput.detected_on || new Date().toISOString().slice(0, 10),
  ].join('|').toLowerCase();

  const existing = await db.collection('changes').findOne({ change_key: changeKey });
  if (existing) return null;

  const change = {
    ...enrichedInput,
    change_key: changeKey,
    detected_at: new Date(),
    confidence: input.confidence || 'confirmed',
  };
  const result = await db.collection('changes').insertOne(change);
  return { ...change, _id: result.insertedId };
}
