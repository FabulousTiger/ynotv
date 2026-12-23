import { describe, expect, it, vi } from 'vitest';

vi.mock('../db/sqlite-adapter', () => ({ dbEvents: { subscribe: vi.fn(() => () => {}) } }));
vi.mock('../services/providerLimits', () => ({ loadProviderLimits: vi.fn() }));

import { watchProviderLimits } from './useProviderLimitSync';

function fakeEvents() {
  const listeners = new Map<string, Set<() => void>>();
  return {
    subscribe: (table: string, fn: () => void) => {
      if (!listeners.has(table)) listeners.set(table, new Set());
      listeners.get(table)!.add(fn);
      return () => listeners.get(table)!.delete(fn);
    },
    emit: (table: string) => listeners.get(table)?.forEach((fn) => fn()),
    count: (table: string) => listeners.get(table)?.size ?? 0,
  };
}

describe('watchProviderLimits', () => {
  it('reloads once on start and again on every sourcesMeta change (sync writes limits there)', () => {
    const events = fakeEvents();
    const reload = vi.fn();
    watchProviderLimits(reload, events.subscribe);
    expect(reload).toHaveBeenCalledTimes(1);
    events.emit('sourcesMeta');
    events.emit('channels');
    events.emit('sourcesMeta');
    expect(reload).toHaveBeenCalledTimes(3);
  });

  it('cleanup unsubscribes and marks pending reloads stale', () => {
    const events = fakeEvents();
    const seen: Array<() => boolean> = [];
    const stop = watchProviderLimits((isStale) => seen.push(isStale), events.subscribe);
    expect(seen[0]()).toBe(false);
    stop();
    expect(seen[0]()).toBe(true);
    expect(events.count('sourcesMeta')).toBe(0);
    events.emit('sourcesMeta');
    expect(seen).toHaveLength(1);
  });
});
