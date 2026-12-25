import { config } from '../config.js';

const BASE = 'https://api.watchmode.com/v1';

async function request(path, params = {}) {
  if (!config.watchmodeKey) return null;
  const url = new URL(`${BASE}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.httpTimeoutMs);
  try {
    const response = await fetch(url, {
      headers: { 'X-API-Key': config.watchmodeKey, accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Watchmode ${response.status}: ${body.slice(0, 250)}`);
    }
    return response.json();
  } finally {
    clearTimeout(timeout);
  }
}

export const watchmode = {
  enabled: Boolean(config.watchmodeKey),
  async listTitles(region, page = 1) {
    return request('/list-titles/', {
      regions: region,
      types: 'movie,tv_series,tv_miniseries,tv_movie',
      source_types: 'sub,free,rent,buy',
      page,
    });
  },
  async titleSources(titleId, region) {
    return request(`/title/${encodeURIComponent(titleId)}/sources/`, { regions: region });
  },
  async recentReleases(startDate, endDate, limit = 100) {
    return request('/title-release-dates/', { start_date: startDate, end_date: endDate, limit });
  },
  async leavingDates(regions, limit = 10) {
    return request('/title-leaving-dates/', { regions: regions.join(','), limit });
  },
  async regions() {
    return request('/regions/');
  },
  async changedSources(dateFrom, dateTo, regions, page = 1, limit = 250) {
    return request('/changes/titles_sources_changed/', {
      date_from: dateFrom, date_to: dateTo, regions: regions.join(','),
      types: 'movie,tv_series,tv_movie,tv_special,tv_miniseries,short_film', page, limit,
    });
  },
  async titleDetails(titleId) {
    return request(`/title/${encodeURIComponent(titleId)}/details/`);
  },
};
