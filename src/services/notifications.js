import { getDatabase } from '../db.js';
import { config } from '../config.js';
import { omdb as defaultOmdb } from '../sources/omdb.js';
import { formatChange, getPosterUrl } from '../utils/format.js';
import { attachPlatformLinks } from './platform-links.js';
import { formatTipFooter, pickTip } from './branding.js';

function matchesSubscriberRegion(subscriber, change) {
  const prefs = Array.isArray(subscriber?.preferred_regions) ? subscriber.preferred_regions : [];
  if (!prefs.length) return true;
  const region = String(change?.region || '').toUpperCase();
  if (!region || region === 'GLOBAL') return true;
  return prefs.some((code) => region.startsWith(String(code || '').toUpperCase()));
}

export async function notifyRealtime(bot, change, { omdbClient = defaultOmdb } = {}) {
  const enrichedChange = await attachPlatformLinks(change);
  let poster = getPosterUrl(enrichedChange);
  if (!poster && omdbClient?.enabled && (enrichedChange.imdb_id || enrichedChange.title)) {
    const omdbInfo = await omdbClient.lookup({
      imdbId: enrichedChange.imdb_id,
      title: enrichedChange.title,
      year: enrichedChange.year,
      mediaType: enrichedChange.media_type,
    }).catch(() => null);
    if (omdbInfo?.posterUrl) poster = omdbInfo.posterUrl;
  }

  const cursor = getDatabase().collection('watchlists').find({
    active: { $ne: false }, realtime_enabled: { $ne: false },
  });
  const tip = pickTip('alerts', String(change?.title || '').length);
  const caption = [
    `<b>${config.botName}</b>`,
    '',
    formatChange(enrichedChange),
    '',
    formatTipFooter(tip),
  ].join('\n');

  for await (const subscriber of cursor) {
    if (!matchesSubscriberRegion(subscriber, enrichedChange)) continue;
    try {
      if (poster && caption.length <= 1024) {
        try {
          await bot.api.sendPhoto(subscriber.chat_id, poster, { caption, parse_mode: 'HTML' });
        } catch (photoError) {
          if (photoError?.error_code === 403) throw photoError;
          console.warn(`[notify] poster delivery failed for ${change.title}: ${photoError.message}`);
          await bot.api.sendMessage(subscriber.chat_id, caption, {
            parse_mode: 'HTML', disable_web_page_preview: true,
          });
        }
      } else {
        await bot.api.sendMessage(subscriber.chat_id, caption, {
          parse_mode: 'HTML', disable_web_page_preview: true,
        });
      }
    } catch (error) {
      if (error?.error_code === 403) {
        await getDatabase().collection('watchlists').updateOne(
          { chat_id: subscriber.chat_id }, { $set: { active: false, last_error: 'blocked_by_user' } },
        );
      } else {
        console.error(`[notify] chat ${subscriber.chat_id}: ${error.message}`);
      }
    }
  }
}
