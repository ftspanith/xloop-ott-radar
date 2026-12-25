export function normalizeTitle(value = '') {
  return String(value)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function canonicalKey({ title, year = null, mediaType = 'movie' }) {
  const normalized = normalizeTitle(title);
  if (!normalized) throw new Error('Title is required.');
  return `${mediaType}:${normalized}:${year || 'unknown'}`;
}

export function safeObjectId(value) {
  return typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);
}
