import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { StoredChannel } from '../../db';

// Tiny hook runner (no DOM in this suite): enough of React to render useProbeRun and run its effects.
const h = vi.hoisted(() => {
  const states: unknown[] = [];
  const refs: { current: unknown }[] = [];
  const effects: { deps?: unknown[]; cleanup?: () => void }[] = [];
  const memos: { deps: unknown[]; value: unknown }[] = [];
  let si = 0, ri = 0, ei = 0, mi = 0;
  let pending: (() => void)[] = [];
  let dirty = false;
  const same = (a?: unknown[], b?: unknown[]) => !!a && !!b && a.length === b.length && a.every((x, k) => Object.is(x, b[k]));
  const react = {
    useState(init: unknown) {
      const k = si++;
      if (!(k in states)) states[k] = typeof init === 'function' ? (init as () => unknown)() : init;
      return [states[k], (v: unknown) => {
        states[k] = typeof v === 'function' ? (v as (p: unknown) => unknown)(states[k]) : v;
        dirty = true;
      }];
    },
    useRef(init: unknown) {
      const k = ri++;
      if (!(k in refs)) refs[k] = { current: init };
      return refs[k];
    },
    useEffect(fn: () => void | (() => void), deps?: unknown[]) {
      const k = ei++;
      const prev = effects[k];
      if (prev && same(prev.deps, deps)) return;
      pending.push(() => {
        prev?.cleanup?.();
        effects[k] = { deps, cleanup: fn() || undefined };
      });
    },
    useMemo(fn: () => unknown, deps: unknown[]) {
      const k = mi++;
      const prev = memos[k];
      if (prev && same(prev.deps, deps)) return prev.value;
      const value = fn();
      memos[k] = { deps, value };
      return value;
    },
    useCallback(fn: unknown, deps: unknown[]) {
      return react.useMemo(() => fn, deps);
    },
  };
  function render<T>(hook: () => T): T {
    let out: T;
    let guard = 0;
    do {
      dirty = false;
      si = ri = ei = mi = 0;
      out = hook();
      const run = pending;
      pending = [];
      run.forEach((f) => f());
    } while (dirty && ++guard < 20);
    return out;
  }
  const probes: { id: string; resolve: () => void }[] = [];
  const record = vi.fn();
  return { react, render, probes, record };
});

vi.mock('react', () => ({ ...h.react, default: h.react }));
vi.mock('../../stores/probeCacheStore', () => {
  const state = { entries: {}, record: h.record, clearCache: () => undefined };
  const useProbeCacheStore = (select: (s: typeof state) => unknown) => select(state);
  useProbeCacheStore.getState = () => state;
  return { useProbeCacheStore };
});
vi.mock('../../services/providerProbe', () => ({
  withProviderProbe: (_id: string, probe: (run: unknown) => Promise<unknown>, parent: unknown) => probe(parent),
}));
vi.mock('../../services/stream-probe', () => ({
  quickProbeChannel: (channel: StoredChannel) => new Promise((resolve) => {
    h.probes.push({
      id: channel.stream_id,
      resolve: () => resolve({ stream_id: channel.stream_id, source_id: channel.source_id, name: channel.name, url: '', status: 'alive' }),
    });
  }),
}));

const { useProbeRun } = await import('../useProbeRun');

const ch = (id: string): StoredChannel => ({ stream_id: id, source_id: 's1', name: id, category_ids: [], direct_url: '' } as StoredChannel);
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeAll(() => {
  const win = (globalThis as unknown as { window?: Record<string, unknown> }).window;
  vi.stubGlobal('window', { ...win, setInterval: () => 0, clearInterval: () => undefined });
});

describe('useProbeRun', () => {
  // Review 2026-12-24: a second match search kept the first run probing its old channels.
  it('cancels the running probe and clears its state when the reset key changes', async () => {
    const first = [ch('old1'), ch('old2')];
    let probe = h.render(() => useProbeRun(first, { resetKey: 'arsenal' }));
    void probe.start();
    await tick();
    probe = h.render(() => useProbeRun(first, { resetKey: 'arsenal' }));
    expect(probe.running).toBe(true);
    expect(Object.keys(probe.probingIds)).toEqual(['old1']);

    const second = [ch('new1')];
    probe = h.render(() => useProbeRun(second, { resetKey: 'hull' }));
    expect(probe.running).toBe(false);
    expect(probe.probingIds).toEqual({});
    expect(probe.total).toBe(1);

    h.probes[0].resolve();
    await tick();
    probe = h.render(() => useProbeRun(second, { resetKey: 'hull' }));
    expect(h.record).not.toHaveBeenCalled();
    expect(h.probes.map((p) => p.id)).toEqual(['old1']);
    expect(probe.doneCount).toBe(0);
  });
});
