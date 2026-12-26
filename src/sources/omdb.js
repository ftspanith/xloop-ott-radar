import { config } from '../config.js';
import { configureDnsOrder, retryAsync } from '../http-helpers.js';

const OMDB_BASE = 'https://www.omdbapi.com/';
configureDnsOrder();

function cleanField(value) {
  const s = String(value || '').trim();
  return s && s.toUpperCase() !== 'N/A' ? s : '';
}

function normalizePosterUrl(raw) {
  const s = cleanField(raw);
  if (!s) return '';
  try {
    const u = new URL(s);
    if (!['https:', 'http:'].includes(u.protocol)) return '';
    if (!/(?:^|\.)(?:media-amazon\.com|media-imdb\.com|image\.tmdb\.org)$/i.test(u.hostname)) return '';
    u.protocol = 'https:';
    return u.href;
  } catch {
    return '';
  }
}

export function createOmdbClient({
  apiKey = config.omdbApiKey,
  fetchImpl = globalThis.fetch,
  timeoutMs = 3500,
  retryAttempts = 2,
} = {}) {
  return {
    get enabled() {
      return Boolean(String(apiKey || config.omdbApiKey || '').trim());
    },

    async lookup({ imdbId = '', title = '', year = null, mediaType = 'movie' } = {}) {
      const key = String(apiKey || config.omdbApiKey || '').trim();
      if (!key || typeof fetchImpl !== 'function') return null;

      const url = new URL(OMDB_BASE);
      url.searchParams.set('apikey', key);
      if (imdbId && /^tt\d+$/i.test(String(imdbId).trim())) {
        url.searchParams.set('i', String(imdbId).trim());
      } else if (title) {
        url.searchParams.set('t', String(title).trim());
        if (year && /^\d{4}$/.test(String(year))) url.searchParams.set('y', String(year));
        url.searchParams.set('type', mediaType === 'tv' || mediaType === 'series' ? 'series' : 'movie');
      } else {
        return null;
      }

      try {
        const data = await retryAsync(async () => {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), Math.max(1000, Number(timeoutMs) || 3500));
          try {
            const response = await fetchImpl(url, {
              headers: { accept: 'application/json' },
              signal: controller.signal,
            });
            if (!response.ok) {
              const err = new Error(`OMDb HTTP ${response.status}`);
              err.statusCode = response.status;
              throw err;
            }
            return await response.json();
          } finally {
            clearTimeout(timer);
          }
        }, { attempts: retryAttempts, delayMs: 250 });

        if (!data || data.Response !== 'True') return null;
        const ratings = Array.isArray(data.Ratings) ? data.Ratings : [];
        const rtEntry = ratings.find((r) => /rotten tomatoes/i.test(String(r?.Source || '')));

        return {
          imdbId: cleanField(data.imdbID),
          imdbRating: cleanField(data.imdbRating),
          imdbVotes: cleanField(data.imdbVotes),
          rottenTomatoes: cleanField(rtEntry?.Value),
          metascore: cleanField(data.Metascore),
          rated: cleanField(data.Rated),
          runtime: cleanField(data.Runtime),
          languages: cleanField(data.Language),
          country: cleanField(data.Country),
          awards: cleanField(data.Awards),
          posterUrl: normalizePosterUrl(data.Poster),
        };
      } catch {
        return null;
      }
    },
  };
}

export const omdb = createOmdbClient();
