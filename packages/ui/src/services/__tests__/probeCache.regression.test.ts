import { expect, it } from 'vitest';
import { cachedResultFor, cacheKey, isFresh, mergeEffectiveResults, pruneExpired, shouldCacheResult } from '../probeCache';
import type { ProbeChannelResult } from '../stream-probe';

it('expires a persisted timeout after two minutes while alive results stay fresh for 30 minutes', () => {
  const alive: ProbeChannelResult = { source_id: 'source', stream_id: 'alive', name: 'Alive', url: '', status: 'alive' };
  const timeout: ProbeChannelResult = { ...alive, stream_id: 'timeout', status: 'dead', error_reason: 'Request timed out' };
  const at = 1_000_000;
  const entries = {
    [cacheKey(alive.source_id, alive.stream_id)]: { result: alive, at },
    [cacheKey(timeout.source_id, timeout.stream_id)]: { result: timeout, at },
  };
  const now = at + 3 * 60_000;

  expect(cachedResultFor(entries, timeout, at + 2 * 60_000 - 1)).toBe(timeout);
  expect(cachedResultFor(entries, timeout, now)).toBeUndefined();
  expect(isFresh(entries['source::timeout'], at + 2 * 60_000)).toBe(false);
  expect(cachedResultFor(entries, alive, at + 29 * 60_000)).toBe(alive);
  expect(pruneExpired(entries, now)).toEqual({ 'source::alive': entries['source::alive'] });
  expect(mergeEffectiveResults([alive, timeout], {}, entries, now)).toEqual({ alive });
  expect(mergeEffectiveResults([alive, timeout], { timeout }, entries, now)).toEqual({ alive, timeout });
});

it('keeps plain (non-transient) dead results cached for the regular TTL so dead-last sorting still works', () => {
  const dead: ProbeChannelResult = { source_id: 'source', stream_id: 'gone', name: 'Gone', url: '', status: 'dead', error_reason: 'HTTP Error 404', http_status: 404 };
  const entries = { [cacheKey(dead.source_id, dead.stream_id)]: { result: dead, at: 0 } };
  expect(shouldCacheResult(dead)).toBe(true);
  expect(cachedResultFor(entries, dead, 29 * 60_000)).toBe(dead);
  expect(cachedResultFor(entries, dead, 31 * 60_000)).toBeUndefined();
});

it('never serves an unfinished (pending/probing) result from the cache', () => {
  const base = { source_id: 'source', stream_id: 'stream', name: 'Channel', url: '' };
  for (const status of ['pending', 'probing'] as const) {
    expect(shouldCacheResult({ ...base, status })).toBe(false);
    expect(isFresh({ result: { ...base, status }, at: 0 }, 1_000)).toBe(false);
  }
});

it('reserves the normal TTL for alive and definite blocked results', () => {
  const base = { source_id: 'source', stream_id: 'stream', name: 'Channel', url: '' };
  for (const status of ['alive', 'geoblocked', 'drm', 'placeholder'] as const) {
    expect(shouldCacheResult({ ...base, status })).toBe(true);
  }
  const failures = [
    { error_reason: 'Timeout' }, { error_reason: 'Connection refused' }, { error_reason: 'Connection limit reached' },
    { error_reason: 'Could not resolve stream URL' }, { error_reason: 'HTTP Error 429', http_status: 429 },
  ];
  for (const failure of failures) {
    const result: ProbeChannelResult = { ...base, status: 'dead', ...failure };
    expect(shouldCacheResult(result)).toBe(false);
    expect(isFresh({ result, at: 0 }, 60_000)).toBe(true);
    expect(isFresh({ result, at: 0 }, 180_000)).toBe(false);
  }
});
