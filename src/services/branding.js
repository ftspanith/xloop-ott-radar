import { FOOTER, ADMIN_BYLINE } from '../config.js';
import { escapeHtml } from '../utils/format.js';

export const SITUATIONAL_TIPS = Object.freeze({
  welcome: Object.freeze([
    'Send /check TITLE anytime to see India & global OTT streaming platforms right away.',
    'Use /add TITLE or search and tap + Watchlist to get notified when platforms change.',
    'First snapshots build the baseline cleanly without sending false new-arrival spam.',
  ]),
  check: Object.freeze([
    'Availability data comes from TMDB / JustWatch snapshots and Watchmode when configured.',
    'Tap + Watchlist below to monitor this title automatically in every future radar scan.',
    'Want India-only alerts? Use /prefs to switch your territory preference anytime.',
  ]),
  search: Object.freeze([
    'Tap Check OTT to see live platforms right now, or + Watchlist to track future drops.',
    'Try adding the release year (for example: /check Maharaja 2024) for exact remake matching.',
  ]),
  watchlist: Object.freeze([
    'All your watchlist titles are rescanned automatically during every collector cycle.',
    'Use Check next to any title to view its current streaming status on demand.',
  ]),
  today: Object.freeze([
    'Use /in for India-only OTT updates, or /week for the past 7 days of verified changes.',
    'Older films returning or arriving on OTT for the first time also appear under /oldott.',
  ]),
  alerts: Object.freeze([
    'Platform tags open direct official title URLs when available, or JustWatch territory pages.',
    'Toggle real-time alerts vs daily morning digest anytime inside /prefs.',
  ]),
  evidence: Object.freeze([
    'Dubbed audio and extended-cut reports stay pending until verified and approved by an admin.',
    'Use /reportdub or /reportextended with a working source URL so admins can confirm quickly.',
  ]),
  status: Object.freeze([
    'Collector scans TMDB trending, India OTT discovery, and all active subscriber watchlists.',
    'Use /prefs to customize alerts, daily digest, and region focus.',
  ]),
  digest: Object.freeze([
    'Morning digest summarizes verified arrivals and departures from the past 24 hours.',
    'Tap /prefs anytime to switch between India-only or India + global notifications.',
  ]),
  trending: Object.freeze([
    'Tap Check OTT next to any trending title to see streaming apps, IMDb ratings, and Xloop availability.',
    'Send /upcoming to inspect upcoming India releases or /in for India-only OTT updates.',
  ]),
  upcoming: Object.freeze([
    'Dates follow official TMDB India release calendars and verified Watchmode departure schedules.',
    'Add upcoming titles to your /watchlist so OTT RADAR alerts you as soon as streaming drops.',
  ]),
  empty: Object.freeze([
    'No stored change matches yet — try /check TITLE to inspect live TMDB availability directly.',
    'First collector passes establish clean snapshots before detecting new arrivals and removals.',
  ]),
});

export function pickTip(situation = 'welcome', seed = 0) {
  const list = SITUATIONAL_TIPS[String(situation || '').trim()] || SITUATIONAL_TIPS.welcome;
  const idx = Math.abs(Math.trunc(Number(seed) || 0)) % list.length;
  return list[idx];
}

export function formatTipFooter(tipText, { footer = FOOTER, extraLine = '', quoted = false } = {}) {
  const safeTip = escapeHtml(tipText || '');
  const inner = quoted ? `"${safeTip}"` : safeTip;
  return [
    `<blockquote><i>${inner}</i></blockquote>`,
    ...(extraLine ? [extraLine] : []),
    `<b>${escapeHtml(footer)}</b>`,
  ].join('\n');
}

export function formatAnnouncement(message, { title = 'Announcement' } = {}) {
  const cleaned = String(message || '')
    .replace(/(?:\r?\n)+\s*(?:[-–—•]?\s*)?(?:from admin\s+@janigaduu|powered by\s+@?janigaduu?)\s*$/gim, '')
    .trim();
  return [
    `<b>${escapeHtml(title)}</b>`,
    '',
    escapeHtml(cleaned || String(message || '').trim()),
    '',
    '<blockquote><i>Official update from OTT RADAR administration.</i></blockquote>',
    `<b>${escapeHtml(ADMIN_BYLINE)}</b>`,
  ].join('\n');
}

export { FOOTER, ADMIN_BYLINE };
