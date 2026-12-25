import { config } from '../config.js';

const BASE = 'https://api.themoviedb.org/3';

async function request(path, params = {}) {
  const url = new URL(`${BASE}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  }
  const headers = { accept: 'application/json' };
  if (config.tmdbToken) {
    headers.Authorization = `Bearer ${config.tmdbToken}`;
  } else if (config.tmdbApiKey) {
    url.searchParams.set('api_key', config.tmdbApiKey);
  } else {
    throw new Error('TMDB credentials are not configured.');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.httpTimeoutMs);
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`TMDB ${response.status}: ${body.slice(0, 250)}`);
    }
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

export const tmdb = {
  async trending(page = 1) {
    return request('/trending/all/week', { language: 'en-US', page });
  },
  async discoverOtt({ mediaType = 'movie', region = 'IN', originalLanguage = '', page = 1 } = {}) {
    const path = mediaType === 'tv' ? '/discover/tv' : '/discover/movie';
    return request(path, {
      language: 'en-US',
      sort_by: 'popularity.desc',
      watch_region: String(region || 'IN').toUpperCase(),
      with_watch_monetization_types: 'flatrate|free|ads',
      ...(originalLanguage ? { with_original_language: originalLanguage } : {}),
      page,
    });
  },
  async search(query) {
    const [movies, series] = await Promise.all([
      request('/search/movie', { query, include_adult: false, language: 'en-US', page: 1 }),
      request('/search/tv', { query, include_adult: false, language: 'en-US', page: 1 }),
    ]);
    const movieResults = (movies.results || []).map((item) => ({ ...item, media_type: 'movie' }));
    const tvResults = (series.results || []).map((item) => ({ ...item, media_type: 'tv' }));
    return [...movieResults, ...tvResults]
      .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
      .slice(0, 8);
  },
  async watchProviders(mediaType, tmdbId) {
    const pathType = mediaType === 'tv' ? 'tv' : 'movie';
    return request(`/${pathType}/${tmdbId}/watch/providers`);
  },
  async details(mediaType, tmdbId) {
    const pathType = mediaType === 'tv' ? 'tv' : 'movie';
    return request(`/${pathType}/${tmdbId}`, { language: 'en-US' });
  },
  async externalIds(mediaType, tmdbId) {
    const pathType = mediaType === 'tv' ? 'tv' : 'movie';
    return request(`/${pathType}/${tmdbId}/external_ids`);
  },
};
