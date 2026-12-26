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

function buildRegionBlocks(providersByRegion = {}, regions = ['IN', 'US', 'GB'], maxRegions = 4) {
  const orderedRegions = [...new Set([...regions, ...Object.keys(providersByRegion || {})])];
  const blocks = [];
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
      ? ` — <a href="${escapeHtml(data.link)}">JustWatch</a>`
      : '';
    blocks.push(`<b>[ ${escapeHtml(region)} ]</b>${regionLink}\n${rows.join('\n')}`);
    if (blocks.length >= maxRegions) break;
  }
  return blocks;
}

export function formatAvailabilityReport({
  item = {},
  mediaType = 'movie',
  providersByRegion = {},
  regions = ['IN', 'US', 'GB'],
  externalIds = {},
  omdbData = null,
  xloopMatch = null,
  tip = '',
  footer = FOOTER,
  maxLength = 3800,
} = {}) {
  const title = item.title || item.name || 'Untitled';
  const originalTitle = item.original_title || item.original_name || '';
  const dateStr = item.release_date || item.first_air_date || '';
  const year = /^\d{4}/.test(dateStr) ? dateStr.slice(0, 4) : '';
  const headerTitle = year ? `${title} (${year})` : title;
  const isTv = mediaType === 'tv' || mediaType === 'series';

  const ratings = [
    omdbData?.imdbRating ? `IMDb ${omdbData.imdbRating}/10` : '',
    Number(item.vote_average) > 0 ? `TMDB ${Number(item.vote_average).toFixed(1)}/10` : '',
    omdbData?.rottenTomatoes ? `RT ${omdbData.rottenTomatoes}` : '',
  ].filter(Boolean);

  const metaParts = [
    isTv ? 'Series' : 'Movie',
    omdbData?.rated || '',
    ...ratings,
    isTv && Number(item.number_of_seasons) > 0 ? `${item.number_of_seasons} Season${item.number_of_seasons === 1 ? '' : 's'}` : '',
    !isTv && Number(item.runtime) > 0 ? `${item.runtime} min` : (omdbData?.runtime || ''),
  ].filter(Boolean);

  const genres = Array.isArray(item.genres) && item.genres.length
    ? item.genres.map((g) => g?.name).filter(Boolean).slice(0, 4).join(', ')
    : '';
  const audioLine = omdbData?.languages
    ? omdbData.languages
    : (item.original_language ? String(item.original_language).toUpperCase() : '');

  const ids = [];
  const imdbId = externalIds?.imdb_id || omdbData?.imdbId || item.imdb_id;
  const tmdbId = item.id || item.tmdb_id;
  if (imdbId) ids.push(`<a href="https://www.imdb.com/title/${escapeHtml(imdbId)}/">IMDb: ${escapeHtml(imdbId)}</a>`);
  if (tmdbId) ids.push(`<a href="https://www.themoviedb.org/${isTv ? 'tv' : 'movie'}/${escapeHtml(tmdbId)}">TMDB: ${escapeHtml(tmdbId)}</a>`);

  const xloopLine = xloopMatch?.matched
    ? `<b>Xloop Site:</b> <a href="${escapeHtml(xloopMatch.watchUrl)}">Available${xloopMatch.quality ? ` (${escapeHtml(xloopMatch.quality)})` : ''}</a>`
    : '';

  const headerLines = [
    `<b>${escapeHtml(headerTitle)}</b>`,
    ...(originalTitle && originalTitle !== title ? [`<i>Original title: ${escapeHtml(originalTitle)}</i>`] : []),
    ...(metaParts.length ? [escapeHtml(metaParts.join(' · '))] : []),
    ...(audioLine ? [`<i>Languages: ${escapeHtml(audioLine)}</i>`] : []),
    ...(genres ? [`<i>Genres: ${escapeHtml(genres)}</i>`] : []),
    ...(ids.length ? [`IDs: ${ids.join(' · ')}`] : []),
    ...(xloopLine ? [xloopLine] : []),
  ];

  const finalTip = tip || 'Use + Add to Watchlist below to monitor future OTT drops automatically.';
  const footerLines = ['', `<blockquote><i>${escapeHtml(finalTip)}</i></blockquote>`, `<b>${escapeHtml(footer)}</b>`];

  const regionBlocks = buildRegionBlocks(providersByRegion, regions, 4);
  if (!regionBlocks.length) {
    const emptyBody = [
      ...headerLines,
      '',
      '<b>OTT Availability</b>',
      `No verified streaming offers found yet in checked regions (${escapeHtml(regions.join(', '))}).`,
      ...footerLines,
    ].join('\n');
    return emptyBody;
  }

  for (let count = regionBlocks.length; count >= 1; count -= 1) {
    const candidate = [
      ...headerLines,
      '',
      ...regionBlocks.slice(0, count),
      '',
      '<i>Availability data: TMDB / JustWatch.</i>',
      ...footerLines,
    ].join('\n');
    if (candidate.length <= maxLength) return candidate;
  }

  // Always fit within maxLength (for Telegram 1024-char photo captions, pass maxLength=980).
  const compact = [
    ...headerLines,
    '',
    regionBlocks[0].split('\n').slice(0, 3).join('\n'),
    '<i>See full region list below · Availability: TMDB / JustWatch.</i>',
    ...footerLines,
  ].join('\n');
  return compact.slice(0, maxLength);
}

export function getPosterUrl(item) {
  if (!item || typeof item !== 'object') return null;
  if (item.poster_url && /^https:\/\/(?:image\.tmdb\.org|m\.media-amazon\.com|ia\.media-imdb\.com)\//i.test(item.poster_url)) {
    return item.poster_url;
  }
  if (item.poster_path && /^\/[A-Za-z0-9._-]+$/.test(item.poster_path)) {
    return `https://image.tmdb.org/t/p/w500${item.poster_path}`;
  }
  if (item.omdb_poster && /^https:\/\/(?:m\.media-amazon\.com|ia\.media-imdb\.com|image\.tmdb\.org)\//i.test(item.omdb_poster)) {
    return item.omdb_poster;
  }
  if (item.backdrop_path && /^\/[A-Za-z0-9._-]+$/.test(item.backdrop_path)) {
    return `https://image.tmdb.org/t/p/w780${item.backdrop_path}`;
  }
  return null;
}
