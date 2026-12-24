import { expect, it } from 'vitest';
import type { StoredChannel } from '../../db';
import { cacheKey, PROBE_CACHE_TTL_MS, type ProbeCacheEntry } from '../probeCache';
import { planProbeQueues, queuedProgress } from '../probeRunPlan';

const now = PROBE_CACHE_TTL_MS * 2;

function channel(id: number, source: string): StoredChannel {
  return { stream_id: String(id), name: `Channel ${id}`, source_id: source, category_ids: [], direct_url: '' };
}

function cached(ch: StoredChannel, at: number): ProbeCacheEntry {
  return {
    at,
    result: { stream_id: ch.stream_id, source_id: ch.source_id, name: ch.name, url: '', status: 'alive', height: 1080 },
  };
}

it('skips fresh cached channels, preserves provider queue order, and counts the whole run', () => {
  const channels = Array.from({ length: 135 }, (_, index) => channel(index, index % 2 === 0 ? 'a' : 'b'));
  const [fresh, expired] = channels;
  const entries = {
    [cacheKey(fresh.source_id, fresh.stream_id)]: cached(fresh, now - 1),
    [cacheKey(expired.source_id, expired.stream_id)]: cached(expired, now - PROBE_CACHE_TTL_MS),
  };
  const plan = planProbeQueues(channels, entries, now);
  expect(plan).toMatchObject({ total: 135, cachedCount: 1, queuedCount: 134 });
  expect([...plan.queues.keys()]).toEqual(['b', 'a']);
  expect(plan.queues.get('a')).toEqual(channels.filter((ch) => ch.source_id === 'a').slice(1));
  expect(plan.queues.get('b')).toEqual(channels.filter((ch) => ch.source_id === 'b'));
});

it('replans a changed channel list without reusing prior queues or matching cache across providers', () => {
  const first = channel(1, 'a');
  const replacement = channel(1, 'b');
  const entries = { [cacheKey(first.source_id, first.stream_id)]: cached(first, now) };
  expect(planProbeQueues([first], entries, now)).toEqual({ queues: new Map(), total: 1, cachedCount: 1, queuedCount: 0 });
  expect(planProbeQueues([replacement], entries, now)).toEqual({
    queues: new Map([['b', [replacement]]]), total: 1, cachedCount: 0, queuedCount: 1,
  });
  expect(planProbeQueues([], entries, now)).toEqual({ queues: new Map(), total: 0, cachedCount: 0, queuedCount: 0 });
});

// The panel counted cached rows as done, so a run showed 40/120 before it probed anything.
it('counts progress over the queued channels only', () => {
  expect(queuedProgress(['a', 'b', 'c'], { a: {}, cached: {} })).toEqual({ done: 1, total: 3 });
  expect(queuedProgress([], { cached: {} })).toEqual({ done: 0, total: 0 });
});
