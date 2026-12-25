import { getDatabase } from '../db.js';

function safeUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const parsed = new URL(value);
    return ['https:', 'http:'].includes(parsed.protocol) ? parsed.href : null;
  } catch {
    return null;
  }
}

function normalizedPlatform(name) {
  const key = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const aliases = new Map([
    ['amazon prime video', 'prime video'],
    ['amazon video', 'prime video'],
    ['prime video', 'prime video'],
    ['disney hotstar', 'disney hotstar'],
    ['disney plus hotstar', 'disney hotstar'],
    ['jiohotstar', 'jiohotstar'],
  ]);
  return aliases.get(key) || key;
}

export async function attachPlatformLinks(change) {
  if (!change?.title_id || !change?.region) return { ...change, platform_links: [] };
  const identity = [];
  if (change.title_id) identity.push({ title_id: change.title_id });
  if (change.canonical_key) identity.push({ canonical_key: change.canonical_key });
  const rows = await getDatabase().collection('availability').find({
    $or: identity,
    region: change.region,
    is_current: true,
  }, {
    projection: {
      platform: 1, platform_id: 1, provider_url: 1,
      availability_url: 1, link: 1, source: 1, offer_type: 1,
    },
  }).toArray();

  const byProvider = new Map();
  for (const row of rows) {
    const name = String(row.platform || '').trim();
    if (!name) continue;
    const key = normalizedPlatform(name) || String(row.platform_id || name);
    const direct = safeUrl(row.provider_url);
    const fallback = safeUrl(row.availability_url || row.link);
    const candidate = direct
      ? { name, url: direct, link_type: 'direct', source: row.source, offer_type: row.offer_type }
      : fallback
        ? { name, url: fallback, link_type: 'justwatch', source: row.source, offer_type: row.offer_type }
        : null;
    if (!candidate) continue;
    const existing = byProvider.get(key);
    // Prefer a true title deep link over a general JustWatch availability page.
    if (!existing || (existing.link_type !== 'direct' && candidate.link_type === 'direct')) {
      byProvider.set(key, candidate);
    }
  }

  // Include the event's own provider too (especially for removals, where it is no longer current).
  const eventName = String(change.platform || '').trim();
  if (eventName) {
    const key = normalizedPlatform(eventName) || eventName;
    const existing = byProvider.get(key);
    const direct = safeUrl(change.provider_url);
    const fallback = safeUrl(change.availability_url);
    const candidate = direct
      ? { name: eventName, url: direct, link_type: 'direct', source: change.source, offer_type: change.offer_type }
      : fallback
        ? { name: eventName, url: fallback, link_type: 'justwatch', source: change.source, offer_type: change.offer_type }
        : null;
    if (candidate && (!existing || (existing.link_type !== 'direct' && candidate.link_type === 'direct'))) {
      byProvider.set(key, candidate);
    }
  }

  const platformLinks = [...byProvider.values()].sort((a, b) => a.name.localeCompare(b.name));
  return { ...change, platform_links: platformLinks };
}
