import { config } from '../config.js';
import { normalizeTitle } from '../utils/normalize.js';
import { configureDnsOrder } from '../http-helpers.js';

configureDnsOrder();

export function createXloopSiteClient({
  siteUrl = config.xloopSiteUrl,
  fetchImpl = globalThis.fetch,
  timeoutMs = 3500,
} = {}) {
  return {
    get enabled() {
      return Boolean(String(siteUrl || config.xloopSiteUrl || '').trim());
    },

    async findTitle({ title = '', year = null, tmdbId = null, imdbId = '', mediaType = '' } = {}) {
      const base = String(siteUrl || config.xloopSiteUrl || '').trim().replace(/\/+$/, '');
      const cleanQuery = String(title || '').trim();
      if (!base || !cleanQuery || typeof fetchImpl !== 'function') return null;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.max(1000, Number(timeoutMs) || 3500));
      try {
        const searchUrl = new URL(`${base}/api/search`);
        searchUrl.searchParams.set('q', cleanQuery);
        searchUrl.searchParams.set('limit', '6');

        const response = await fetchImpl(searchUrl, {
          headers: { accept: 'application/json' },
          signal: controller.signal,
        });
        if (!response.ok) return null;
        const payload = await response.json().catch(() => null);
        const candidates = Array.isArray(payload?.results) ? payload.results : [];
        if (!candidates.length) return null;

        const targetTmdb = tmdbId ? String(tmdbId).trim() : '';
        const targetImdb = imdbId ? String(imdbId).trim().toLowerCase() : '';
        const targetTitle = normalizeTitle(cleanQuery);
        const targetYear = year ? Number(year) : null;
        const isTv = mediaType === 'tv' || mediaType === 'series';

        const matched = candidates.find((doc) => {
          if (targetTmdb && String(doc?.tmdbId || '').trim() === targetTmdb) {
            if (!mediaType) return true;
            const docIsTv = doc?.type === 'series' || doc?.type === 'anime';
            return docIsTv === isTv;
          }
          if (targetImdb && String(doc?.imdbId || '').trim().toLowerCase() === targetImdb) return true;
          const docTitle = normalizeTitle(doc?.title || '');
          if (!docTitle || docTitle !== targetTitle) return false;
          if (targetYear && doc?.year && Math.abs(Number(doc.year) - targetYear) > 1) return false;
          return true;
        });

        if (!matched || !matched._id) return null;
        const docId = encodeURIComponent(String(matched._id));
        const isSeriesDoc = matched.type === 'series' || matched.type === 'anime';
        return {
          matched: true,
          id: String(matched._id),
          title: String(matched.title || cleanQuery),
          type: String(matched.type || 'movie'),
          year: Number(matched.year) || targetYear || null,
          quality: String(matched.quality || (Array.isArray(matched.formats) ? matched.formats[0] : '') || '').trim(),
          language: String(matched.language || '').trim(),
          watchUrl: `${base}/watch.html?id=${docId}${isSeriesDoc ? '&type=series' : ''}`,
        };
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export const xloopSite = createXloopSiteClient();
