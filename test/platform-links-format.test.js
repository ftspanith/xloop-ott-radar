import test from 'node:test';
import assert from 'node:assert/strict';
import { formatChange } from '../src/utils/format.js';

test('formats one clickable OTT tag per provider and prefers direct title links', () => {
  const message = formatChange({
    title: 'The Dark Knight',
    original_title: 'The Dark Knight',
    change_type: 'catalogue_addition',
    platform: 'Prime Video',
    region: 'IN',
    confidence: 'confirmed',
    platform_links: [
      { name: 'Prime Video', url: 'https://www.primevideo.com/detail/0JKQMPWCE3RTK5TFZCSIC3H7XO', link_type: 'direct' },
      { name: 'JioHotstar', url: 'https://www.hotstar.com/in/movies/the-dark-knight/1971000395', link_type: 'direct' },
    ],
  });
  assert.match(message, /href="https:\/\/www\.primevideo\.com\/detail\/0JKQMPWCE3RTK5TFZCSIC3H7XO"/);
  assert.match(message, /href="https:\/\/www\.hotstar\.com\/in\/movies\/the-dark-knight\/1971000395"/);
  assert.match(message, /Watch on:.*Prime Video.*JioHotstar/);
});

test('marks JustWatch fallback links instead of presenting them as direct OTT links', () => {
  const message = formatChange({
    title: 'Example', change_type: 'catalogue_addition', platform: 'Netflix', region: 'IN',
    platform_links: [{ name: 'Netflix', url: 'https://www.justwatch.com/in/movie/example', link_type: 'justwatch' }],
  });
  assert.match(message, /Netflix · JustWatch/);
});

test('rejects non-http provider URLs', () => {
  const message = formatChange({
    title: 'Example', change_type: 'catalogue_addition', platform: 'Netflix', region: 'IN',
    provider_url: 'javascript:alert(1)', availability_url: 'https://www.justwatch.com/in/movie/example',
  });
  assert.match(message, /href="https:\/\/www\.justwatch\.com\/in\/movie\/example"/);
  assert.doesNotMatch(message, /javascript:/);
});
