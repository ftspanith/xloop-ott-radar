import { FOOTER } from '../config.js';
import { pickTip, formatTipFooter } from './branding.js';
import { escapeHtml } from '../utils/format.js';

export const SPINNER_FRAMES = Object.freeze(['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']);

export const RADAR_STAGES = Object.freeze({
  check: Object.freeze([
    { pct: 22, label: 'Searching TMDB', tipKey: 'search', status: 'Finding exact movie or series metadata...' },
    { pct: 58, label: 'Scanning OTT', status: 'Checking India & global streaming platforms...', tipKey: 'check' },
    { pct: 88, label: 'Building Card', status: 'Loading IMDb ratings, poster & Xloop Site availability...', tipKey: 'check' },
  ]),
  search: Object.freeze([
    { pct: 35, label: 'Searching TMDB', tipKey: 'search', status: 'Matching titles and release years...' },
    { pct: 82, label: 'Preparing List', status: 'Sorting top matches and interactive buttons...', tipKey: 'search' },
  ]),
  trending: Object.freeze([
    { pct: 35, label: 'Fetching Trending', tipKey: 'today', status: 'Reading weekly trending titles from TMDB...' },
    { pct: 82, label: 'Building Feed', status: 'Preparing quick OTT check & watchlist buttons...', tipKey: 'today' },
  ]),
  upcoming: Object.freeze([
    { pct: 35, label: 'Checking Calendar', tipKey: 'alerts', status: 'Checking upcoming India & OTT release schedules...' },
    { pct: 82, label: 'Formatting List', status: 'Organizing dates and quick lookup buttons...', tipKey: 'alerts' },
  ]),
  scan: Object.freeze([
    { pct: 18, label: 'TMDB Trending', tipKey: 'status', status: 'Scanning trending titles & global availability...' },
    { pct: 46, label: 'India OTT Discover', tipKey: 'status', status: 'Scanning India regional & popular OTT releases...' },
    { pct: 74, label: 'Watchlist Sync', tipKey: 'watchlist', status: 'Rescanning all subscriber watchlist titles...' },
    { pct: 92, label: 'Finishing Sync', tipKey: 'status', status: 'Saving snapshots and checking new arrivals...' },
  ]),
});

export function renderRadarBar(percent, width = 10) {
  const clamped = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
  const filled = Math.round((clamped / 100) * width);
  return `[${'▓'.repeat(filled)}${'░'.repeat(Math.max(0, width - filled))}] ${clamped}%`;
}

export function buildRadarProgressText({
  mode = 'check',
  stageIndex = 0,
  frameIndex = 0,
  query = '',
  stageOverride = null,
} = {}) {
  const stages = RADAR_STAGES[mode] || RADAR_STAGES.check;
  const baseStage = stages[Math.max(0, Math.min(stages.length - 1, stageIndex))];
  const stage = stageOverride && typeof stageOverride === 'object'
    ? {
      pct: Number.isFinite(Number(stageOverride.pct)) ? Number(stageOverride.pct) : baseStage.pct,
      label: String(stageOverride.label || baseStage.label),
      status: String(stageOverride.status || baseStage.status),
      tipKey: String(stageOverride.tipKey || baseStage.tipKey || 'check'),
    }
    : baseStage;

  const spinner = SPINNER_FRAMES[Math.abs(Number(frameIndex) || 0) % SPINNER_FRAMES.length];
  const bar = renderRadarBar(stage.pct);
  const safeQuery = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 72);
  const tip = pickTip(stage.tipKey || 'check', frameIndex);

  return [
    '<b>Xloop OTT RADAR</b>',
    ...(safeQuery ? [`<code>${escapeHtml(safeQuery)}</code>`] : []),
    '',
    `${spinner} <code>${escapeHtml(bar)}</code> • <b>${escapeHtml(stage.label)}</b>`,
    `<i>${escapeHtml(stage.status)}</i>`,
    '',
    formatTipFooter(tip, { footer: FOOTER }),
  ].join('\n');
}

export async function startRadarProgress(ctx, { mode = 'check', query = '' } = {}) {
  const initial = buildRadarProgressText({ mode, stageIndex: 0, frameIndex: 0, query });
  let msg = null;
  try {
    msg = await ctx.reply(initial, { parse_mode: 'HTML', disable_web_page_preview: true });
  } catch {
    return {
      messageId: null,
      async step() {},
      async replace(text, extra = {}) { return ctx.reply(text, { parse_mode: 'HTML', disable_web_page_preview: true, ...extra }); },
      async cleanup() {},
    };
  }

  const chatId = msg?.chat?.id ?? ctx.chat?.id;
  const messageId = msg?.message_id ?? null;
  let lastEditAt = Date.now();
  let frame = 0;

  async function step(stageIndexOrOverride, { minGapMs = 350 } = {}) {
    if (!chatId || !messageId || !ctx?.api?.editMessageText) return;
    const elapsed = Date.now() - lastEditAt;
    if (elapsed < minGapMs) return;
    frame += 1;
    const isOverride = stageIndexOrOverride && typeof stageIndexOrOverride === 'object';
    const text = buildRadarProgressText({
      mode,
      stageIndex: isOverride ? 0 : Number(stageIndexOrOverride) || 0,
      frameIndex: frame,
      query,
      stageOverride: isOverride ? stageIndexOrOverride : null,
    });
    lastEditAt = Date.now();
    await ctx.api.editMessageText(chatId, messageId, text, {
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }).catch(() => {});
  }

  async function replace(text, extra = {}) {
    if (chatId && messageId && ctx?.api?.editMessageText) {
      try {
        return await ctx.api.editMessageText(chatId, messageId, text, {
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          ...extra,
        });
      } catch (err) {
        if (/message is not modified/i.test(String(err?.description || err?.message || ''))) return null;
      }
    }
    return ctx.reply(text, { parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
  }

  async function cleanup() {
    if (chatId && messageId && ctx?.api?.deleteMessage) {
      await ctx.api.deleteMessage(chatId, messageId).catch(() => {});
    }
  }

  return { messageId, chatId, step, replace, cleanup };
}
