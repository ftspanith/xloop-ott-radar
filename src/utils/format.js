import { FOOTER } from '../config.js';

export function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function isHttpUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

export function formatChange(change) {
  const title = escapeHtml(change.title || 'Unknown title');
  const originalTitle = change.original_title && change.original_title !== change.title
    ? `\nOriginal title: ${escapeHtml(change.original_title)}` : '';
  const type = escapeHtml(String(change.change_type || 'update').replaceAll('_', ' ').toUpperCase());
  const platform = escapeHtml(change.platform || 'Unknown service');
  const region = escapeHtml(change.region || 'Global');
  const language = change.language ? `\nAudio: ${escapeHtml(change.language)}` : '';
  const version = change.version ? `\nEdition: ${escapeHtml(change.version)}` : '';
  const date = change.release_date
    ? `\nDate: ${escapeHtml(change.release_date)}`
    : change.leave_date
      ? `\nLeaving: ${escapeHtml(change.leave_date)}`
      : '';
  const source = isHttpUrl(change.source_url)
    ? `\n<a href="${escapeHtml(change.source_url)}">Source / evidence</a>`
    : '';
  const ids = [];
  if (change.imdb_id) {
    const imdbId = escapeHtml(change.imdb_id);
    ids.push(`<a href="https://www.imdb.com/title/${imdbId}/">IMDb: ${imdbId}</a>`);
  }
  if (change.tmdb_id) {
    const mediaPath = change.media_type === 'tv' || change.media_type === 'series' ? 'tv' : 'movie';
    const tmdbId = escapeHtml(change.tmdb_id);
    ids.push(`<a href="https://www.themoviedb.org/${mediaPath}/${tmdbId}">TMDB: ${tmdbId}</a>`);
  }
  const idLine = ids.length ? `\nIDs: ${ids.join(' · ')}` : '';
  const providerLinks = Array.isArray(change.platform_links) ? change.platform_links : [];
  const linkRows = providerLinks
    .filter((item) => item && item.name && isHttpUrl(item.url))
    .slice(0, 12)
    .map((item) => {
      const label = escapeHtml(item.name);
      const via = item.link_type === 'justwatch' ? ' · JustWatch' : '';
      return `<a href="${escapeHtml(item.url)}">${label}${via}</a>`;
    });
  if (!linkRows.length) {
    const directUrl = isHttpUrl(change.provider_url) ? change.provider_url : null;
    const fallbackUrl = isHttpUrl(change.availability_url) ? change.availability_url : null;
    const url = directUrl || fallbackUrl;
    if (url) linkRows.push(`<a href="${escapeHtml(url)}">${platform}${directUrl ? '' : ' · JustWatch'}</a>`);
  }
  const moreCount = Math.max(0, providerLinks.filter((item) => item && item.name && isHttpUrl(item.url)).length - linkRows.length);
  const watchLine = linkRows.length
    ? `\nWatch on: ${linkRows.join(' · ')}${moreCount ? ` · +${moreCount} more` : ''}`
    : '';
  const attribution = change.source === 'tmdb' || providerLinks.some((item) => item?.link_type === 'justwatch')
    ? '\n<i>Availability data: TMDB / JustWatch.</i>'
    : '';
  return `<b>${title}</b>${originalTitle}\n${type}\n${platform} · ${region}${language}${version}${date}${idLine}${watchLine}\nConfidence: ${escapeHtml(change.confidence || 'unverified').toUpperCase()}${source}${attribution}`;
}

export function formatAvailabilityReport({
  item = {},
  mediaType = 'movie',
  providersByRegion = {},
  regions = ['IN', 'US', 'GB'],
  externalIds = {},
  tip = '',
  footer = FOOTER,
} = {}) {
  const title = item.title || item.name || 'Untitled';
  const originalTitle = item.original_title || item.original_name || '';
  const dateStr = item.release_date || item.first_air_date || '';
  const year = /^\d{4}/.test(dateStr) ? dateStr.slice(0, 4) : '';
  const headerTitle = year ? `${title} (${year})` : title;
  const isTv = mediaType === 'tv' || mediaType === 'series';

  const metaParts = [
    isTv ? 'Series' : 'Movie',
    Number(item.vote_average) > 0 ? `TMDB ${Number(item.vote_average).toFixed(1)}/10` : '',
    item.original_language ? String(item.original_language).toUpperCase() : '',
    isTv && Number(item.number_of_seasons) > 0 ? `${item.number_of_seasons} Season${item.number_of_seasons === 1 ? '' : 's'}` : '',
    !isTv && Number(item.runtime) > 0 ? `${item.runtime} min` : '',
  ].filter(Boolean);

  const genres = Array.isArray(item.genres) && item.genres.length
    ? item.genres.map((g) => g?.name).filter(Boolean).slice(0, 4).join(', ')
    : '';

  const ids = [];
  const imdbId = externalIds?.imdb_id || item.imdb_id;
  const tmdbId = item.id || item.tmdb_id;
  if (imdbId) ids.push(`<a href="https://www.imdb.com/title/${escapeHtml(imdbId)}/">IMDb: ${escapeHtml(imdbId)}</a>`);
  if (tmdbId) ids.push(`<a href="https://www.themoviedb.org/${isTv ? 'tv' : 'movie'}/${escapeHtml(tmdbId)}">TMDB: ${escapeHtml(tmdbId)}</a>`);

  const lines = [
    `<b>${escapeHtml(headerTitle)}</b>`,
    ...(originalTitle && originalTitle !== title ? [`<i>Original title: ${escapeHtml(originalTitle)}</i>`] : []),
    ...(metaParts.length ? [escapeHtml(metaParts.join(' · '))] : []),
    ...(genres ? [`<i>Genres: ${escapeHtml(genres)}</i>`] : []),
    ...(ids.length ? [`IDs: ${ids.join(' · ')}`] : []),
  ];

  const orderedRegions = [...new Set([...regions, ...Object.keys(providersByRegion || {})])];
  const regionBlocks = [];
  for (const region of orderedRegions) {
    const data = providersByRegion?.[region];
    if (!data) continue;
    const rows = [];
    const groups = [
      ['Stream', data.flatrate],
      ['Free', data.free],
      ['Ads', data.ads],
      ['Rent', data.rent],
      ['Buy', data.buy],
    ];
    for (const [label, list] of groups) {
      if (!Array.isArray(list) || !list.length) continue;
      const names = [...new Set(list.map((entry) => String(entry?.provider_name || entry?.name || '').trim()).filter(Boolean))];
      if (names.length) rows.push(`  • <b>${label}:</b> ${escapeHtml(names.join(', '))}`);
    }
    if (!rows.length) continue;
    const regionLink = isHttpUrl(data.link)
      ? ` — <a href="${escapeHtml(data.link)}">View on JustWatch</a>`
      : '';
    regionBlocks.push(`<b>[ ${escapeHtml(region)} ]</b>${regionLink}\n${rows.join('\n')}`);
    if (regionBlocks.length >= 4) break;
  }

  lines.push('');
  if (regionBlocks.length) {
    lines.push(...regionBlocks, '', '<i>Availability data: TMDB / JustWatch.</i>');
  } else {
    lines.push(
      '<b>OTT Availability</b>',
      'No verified streaming offers found yet in checked regions (' + escapeHtml(regions.join(', ')) + ').'
    );
  }

  const finalTip = tip || 'Use + Watchlist below to monitor future OTT drops automatically.';
  lines.push('', `<blockquote><i>${escapeHtml(finalTip)}</i></blockquote>`, `<b>${escapeHtml(footer)}</b>`);
  return lines.join('\n');
}

export function getPosterUrl(change) {
  if (change.poster_url && /^https:\/\/image\.tmdb\.org\//i.test(change.poster_url)) return change.poster_url;
  if (change.poster_path && /^\/[A-Za-z0-9._-]+$/.test(change.poster_path)) {
    return `https://image.tmdb.org/t/p/w500${change.poster_path}`;
  }
  return null;
}
