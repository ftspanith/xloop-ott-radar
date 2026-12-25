import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTitle } from '../src/utils/normalize.js';

function snapshotKey(titleId, region, providerId, offerType) {
  return ['tmdb', titleId, region, providerId, offerType].join('|');
}

test('same provider offer produces a stable snapshot key', () => {
  assert.equal(snapshotKey('movie:11', 'IN', '8', 'flatrate'), snapshotKey('movie:11', 'IN', '8', 'flatrate'));
});

test('different country or offer type is a different availability record', () => {
  assert.notEqual(snapshotKey('movie:11', 'IN', '8', 'flatrate'), snapshotKey('movie:11', 'US', '8', 'flatrate'));
  assert.notEqual(snapshotKey('movie:11', 'IN', '8', 'flatrate'), snapshotKey('movie:11', 'IN', '8', 'rent'));
});

test('titles with alternate punctuation normalize to the same matching key', () => {
  assert.equal(normalizeTitle('Spider-Man: No Way Home'), normalizeTitle('Spider Man No Way Home'));
});
