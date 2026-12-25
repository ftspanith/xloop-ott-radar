import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTitle, canonicalKey } from '../src/utils/normalize.js';
import { formatChange, getPosterUrl } from '../src/utils/format.js';

test('normalizes punctuation, accents and ampersands', () => {
  assert.equal(normalizeTitle('Amélie & Co.: Redux!'), 'amelie and co redux');
});

test('canonical key includes type and year', () => {
  assert.equal(canonicalKey({ title: 'Dune: Part Two', year: 2024, mediaType: 'movie' }), 'movie:dune part two:2024');
});

test('rejects blank titles', () => {
  assert.throws(() => canonicalKey({ title: '   ' }));
});

test('formats original title plus clickable IMDb and TMDB identifiers', () => {
  const message = formatChange({
    title: 'The Dark Knight', original_title: 'The Dark Knight',
    imdb_id: 'tt0468569', tmdb_id: 155, media_type: 'movie',
    change_type: 'catalogue_addition', platform: 'Netflix', region: 'IN',
  });
  assert.match(message, /IMDb: tt0468569/);
  assert.match(message, /TMDB: 155/);
  assert.match(message, /imdb\.com\/title\/tt0468569/);
  assert.match(message, /themoviedb\.org\/movie\/155/);
});

test('shows localized and original titles when they differ', () => {
  const message = formatChange({ title: 'The Raid', original_title: 'Serbuan Maut' });
  assert.match(message, /Original title: Serbuan Maut/);
});

test('builds poster URLs safely and ignores non-TMDB paths', () => {
  assert.equal(getPosterUrl({ poster_path: '/abc123.jpg' }), 'https://image.tmdb.org/t/p/w500/abc123.jpg');
  assert.equal(getPosterUrl({ poster_path: 'https://evil.example/poster.jpg' }), null);
});
