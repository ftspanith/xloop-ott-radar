import { config } from '../config.js';
import { getDatabase } from '../db.js';
import { formatChange, getPosterUrl } from '../utils/format.js';
import { attachPlatformLinks } from './platform-links.js';
import { formatTipFooter, pickTip } from './branding.js';

function localClock(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: config.timezone, hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric',
  }).formatToParts(date);
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

function matchesSubscriberRegion(subscriber, change) {
  const prefs = Array.isArray(subscriber?.preferred_regions) ? subscriber.preferred_regions : [];
  if (!prefs.length) return true;
  const region = String(change?.region || '').toUpperCase();
  if (!region || region === 'GLOBAL') return true;
  return prefs.some((code) => region.startsWith(String(code || '').toUpperCase()));
}

export async function sendDailyDigest(bot) {
  const db = getDatabase();
  const today = localClock();
  const digestKey = `${today.year}-${today.month}-${today.day}`;
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const changes = await db.collection('changes')
    .find({ detected_at: { $gte: since }, confidence: { $in: ['confirmed', 'probable'] } })
    .sort({ detected_at: -1 }).limit(25).toArray();
  if (!changes.length) return { sent: 0, changes: 0 };
  const enrichedChanges = await Promise.all(changes.map(attachPlatformLinks));

  const cursor = db.collection('watchlists').find({
    active: { $ne: false }, daily_digest_enabled: { $ne: false }, last_digest_key: { $ne: digestKey },
  });
  let sent = 0;
  for await (const subscriber of cursor) {
    const filtered = enrichedChanges.filter((change) => matchesSubscriberRegion(subscriber, change));
    if (!filtered.length) continue;
    try {
      const withPosters = filtered.filter((change) => getPosterUrl(change));
      const withoutPosters = filtered.filter((change) => !getPosterUrl(change));
      const intro = [
        `<b>${config.botName} · Daily Digest</b>`,
        `${filtered.length} verified / probable catalogue updates${withPosters.length ? ` (${withPosters.length} poster cards follow)` : ''}.`,
        '',
        formatTipFooter(pickTip('digest', sent)),
      ].join('\n');
      await bot.api.sendMessage(subscriber.chat_id, intro, { parse_mode: 'HTML' });

      for (let index = 0; index < withPosters.length; index += 10) {
        const media = withPosters.slice(index, index + 10).map((change) => ({
          type: 'photo',
          media: getPosterUrl(change),
          caption: formatChange(change),
          parse_mode: 'HTML',
        }));
        if (media.length === 1) {
          await bot.api.sendPhoto(subscriber.chat_id, media[0].media, {
            caption: media[0].caption, parse_mode: 'HTML',
          });
        } else {
          await bot.api.sendMediaGroup(subscriber.chat_id, media);
        }
      }
      if (withoutPosters.length) {
        let textChunk = '';
        for (const change of withoutPosters) {
          const formatted = formatChange(change);
          if (textChunk && textChunk.length + formatted.length + 2 > 3800) {
            await bot.api.sendMessage(subscriber.chat_id, textChunk, {
              parse_mode: 'HTML', disable_web_page_preview: true,
            });
            textChunk = '';
          }
          textChunk += `${textChunk ? '\n\n' : ''}${formatted}`;
        }
        if (textChunk) {
          await bot.api.sendMessage(subscriber.chat_id, textChunk, {
            parse_mode: 'HTML', disable_web_page_preview: true,
          });
        }
      }
      await db.collection('watchlists').updateOne({ _id: subscriber._id }, { $set: { last_digest_key: digestKey } });
      sent += 1;
    } catch (error) {
      if (error?.error_code === 403) {
        await db.collection('watchlists').updateOne(
          { chat_id: subscriber.chat_id }, { $set: { active: false, last_error: 'blocked_by_user' } },
        );
      } else {
        console.error(`[digest] chat ${subscriber.chat_id}: ${error.message}`);
      }
    }
  }
  return { sent, changes: changes.length };
}

export function isDigestTime(date = new Date()) {
  const clock = localClock(date);
  return Number(clock.hour) === config.digestHour && Number(clock.minute) === 0;
}
