// Run: node --test .github/scripts/next-beta.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextBetaNumber } from './next-beta.mjs';

test('a new base starts at 1', () => {
  assert.equal(nextBetaNumber('2.6.1', ['refs/tags/v2.6.0-beta.10']), 1);
  assert.equal(nextBetaNumber('2.6.1', []), 1);
});

test('continues after the highest tag of the same base, numerically', () => {
  const tags = ['refs/tags/v2.6.0-beta.8', 'refs/tags/v2.6.0-beta.10', 'refs/tags/v2.6.0-beta.9', 'refs/tags/v2.6.0-beta.9^{}'];
  assert.equal(nextBetaNumber('2.6.0', tags), 11);
});

test('ignores other bases, prefixes and non-numeric suffixes', () => {
  const tags = ['v2.6.0-beta.3', 'v2.6.00-beta.50', 'v12.6.0-beta.40', 'v2.6.0-beta.7a', 'v2.6.0-beta.', 'v2.6.0-fork.20'];
  assert.equal(nextBetaNumber('2.6.0', tags), 4);
});
