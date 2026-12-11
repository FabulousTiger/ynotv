import type { StoredChannel } from '../db';
import { cachedResultFor, type ProbeCacheEntry } from './probeCache';

export function planProbeQueues(
  channels: readonly StoredChannel[],
  cacheEntries: Record<string, ProbeCacheEntry>,
  now: number
) {
  const queues = new Map<string, StoredChannel[]>();
  let cachedCount = 0;
  for (const channel of channels) {
    if (cachedResultFor(cacheEntries, channel, now)) {
      cachedCount++;
      continue;
    }
    const queue = queues.get(channel.source_id);
    if (queue) queue.push(channel);
    else queues.set(channel.source_id, [channel]);
  }
  return { queues, cachedCount, total: channels.length, queuedCount: channels.length - cachedCount };
}
