import { describe, expect, it, vi } from 'vitest';
import { connections, createConnectionManager, updateProviderConnectionLimits } from '../connectionManager';
import { reserveMainPlayback } from '../playbackLeaseLifecycle';
import { isTransientFailure, shouldCacheResult } from '../probeCache';
import { withProviderProbe } from '../providerProbe';
import { createProbeRun } from '../probeRun';

describe('connection manager', () => {
  const makeManager = (limit: number | null = 1) => createConnectionManager({ limitFor: () => limit });

  it('preempts a probe for playback at the limit', () => {
    const manager = makeManager();
    const onPreempt = vi.fn();
    const probe = manager.tryAcquireProbe('a', onPreempt);
    const playback = manager.acquirePlayback('a', 'main');
    expect(playback).toMatchObject({ conflict: false, preempted: [probe] });
    expect(onPreempt).toHaveBeenCalledTimes(1);
    probe?.release();
    expect(manager.tryAcquireProbe('a')).toBeNull();
  });

  it('serves deferred probes in order after playback releases', async () => {
    const manager = makeManager();
    const { lease } = manager.acquirePlayback('a', 'main');
    const first = manager.waitForProbeSlot('a');
    const second = manager.waitForProbeSlot('a');
    expect(manager.tryAcquireProbe('a')).toBeNull();
    lease.release();
    (await first)?.release();
    expect(await second).toMatchObject({ providerId: 'a', purpose: 'probe' });
  });

  it('swaps playback leases without granting a queued probe', async () => {
    const manager = makeManager();
    const main = manager.acquirePlayback('a', 'main', 'one').lease;
    const slot = manager.acquirePlayback('b', 'slot2', 'two').lease;
    const granted = vi.fn();
    const waiting = manager.waitForProbeSlot('a').then(granted);
    const published = vi.fn();
    manager.subscribe(published);

    manager.swapLeases('main', 'slot2');
    main.release();
    slot.release();
    await Promise.resolve();
    expect(granted).not.toHaveBeenCalled();
    expect(published).toHaveBeenCalledTimes(1);
    expect(manager.getPlayback('main')).toMatchObject({ id: slot.id, providerId: 'b', streamId: 'two', purpose: 'main' });
    expect(manager.getPlayback('slot2')).toMatchObject({ id: main.id, providerId: 'a', streamId: 'one', purpose: 'slot2' });
    manager.getPlayback('slot2')?.release();
    await waiting;
    expect(granted).toHaveBeenCalledWith(expect.objectContaining({ providerId: 'a', purpose: 'probe' }));
  });

  it('moves a playback lease when the other purpose is empty', () => {
    const manager = makeManager();
    const lease = manager.acquirePlayback('a', 'main').lease;
    manager.swapLeases('main', 'slot3');
    expect(manager.getPlayback('main')).toBeUndefined();
    expect(manager.getPlayback('slot3')).toMatchObject({ id: lease.id, purpose: 'slot3' });
  });

  it('holds a queued probe across retry until the main lease is finally released', async () => {
    const manager = makeManager();
    const { lease } = manager.acquirePlayback('a', 'main', 'one');
    const granted = vi.fn();
    const waiting = manager.waitForProbeSlot('a').then(granted);

    await Promise.resolve(); // Between attempts, main still owns the connection.
    expect(manager.getPlayback('main')).toBe(lease);
    expect(granted).not.toHaveBeenCalled();
    const retried = reserveMainPlayback(manager, 'a', 'one', false)!;
    expect(retried).toBe(lease);
    await Promise.resolve();
    expect(granted).not.toHaveBeenCalled();
    retried.release();
    await waiting;
    expect(granted).toHaveBeenCalledOnce();
  });

  it('reports playback conflicts and keeps providers independent', () => {
    const manager = makeManager();
    manager.acquirePlayback('a', 'main');
    expect(manager.acquirePlayback('a', 'slot2').conflict).toBe(true);
    expect(manager.acquirePlayback('b', 'slot3').conflict).toBe(false);
    expect(manager.tryAcquireProbe('c')).not.toBeNull();
  });

  it.each([null, 2])('permits playback and a serial probe with limit %s', async (limit) => {
    const manager = makeManager(limit);
    manager.acquirePlayback('a', 'main');
    const probe = await manager.waitForProbeSlot('a');
    expect(probe).not.toBeNull();
    expect(manager.tryAcquireProbe('a')).toBeNull();
    expect(manager.acquirePlayback('a', 'slot2').preempted).toHaveLength(limit === null ? 0 : 1);
    expect(manager.acquirePlayback('a', 'slot3').conflict).toBe(limit !== null);
  });

  it('returns null on abort and removes the waiter', async () => {
    const manager = makeManager();
    const { lease } = manager.acquirePlayback('a', 'main');
    const controller = new AbortController();
    const waiting = manager.waitForProbeSlot('a', controller.signal);
    controller.abort();
    expect(await waiting).toBeNull();
    expect(await manager.waitForProbeSlot('b', controller.signal)).toBeNull();
    lease.release();
    expect(manager.tryAcquireProbe('a')).not.toBeNull();
  });

  it('replaces a playback purpose and notifies on lease changes only', () => {
    const manager = makeManager();
    const changes = vi.fn();
    const unsubscribe = manager.subscribe(changes);
    const old = manager.acquirePlayback('a', 'main', 'one').lease;
    expect(manager.acquirePlayback('a', 'main', 'two').conflict).toBe(false);
    const current = manager.acquirePlayback('b', 'main', 'three').lease;
    old.release();
    const probe = manager.tryAcquireProbe('a');
    const snapshot = manager.snapshot();
    expect(snapshot).toBe(manager.snapshot());
    expect(snapshot).toEqual({
      a: { limit: 1, playing: [], probing: true, free: false },
      b: { limit: 1, playing: [{ purpose: 'main', streamId: 'three' }], probing: false, free: false },
    });
    probe?.release();
    expect(manager.tryAcquireProbe('a')).not.toBeNull();
    current.release();
    current.release();
    expect(changes).toHaveBeenCalledTimes(7);
    unsubscribe();
    manager.acquirePlayback('b', 'main');
    expect(changes).toHaveBeenCalledTimes(7);
  });

  it('waits for preempted native work to drain before admitting another probe', async () => {
    const manager = makeManager();
    let finish!: () => void;
    const draining = new Promise<void>((resolve) => { finish = resolve; });
    manager.tryAcquireProbe('a', () => draining);
    const { lease } = manager.acquirePlayback('a', 'main');
    const waiting = manager.waitForProbeSlot('a');
    lease.release();
    expect(manager.tryAcquireProbe('a')).toBeNull();
    finish();
    expect(await waiting).toMatchObject({ providerId: 'a' });
  });

  it('discards a preempted result as transient and leaves the parent run active', async () => {
    updateProviderConnectionLimits([{ id: 'preempt', max_connections: '1' }]);
    const run = createProbeRun();
    let finish!: () => void;
    const native = new Promise<void>((resolve) => { finish = resolve; });
    const work = withProviderProbe('preempt', () => native, run);
    await Promise.resolve();
    const { lease } = connections.acquirePlayback('preempt', 'main');
    try {
      finish();
      const error = await work.catch((err: Error) => err);
      expect(error).toHaveProperty('message', 'Provider in use by playback');
      expect(run.cancelled).toBe(false);
      const result = {
        source_id: 'preempt', stream_id: 'one', name: 'One', url: '', status: 'dead' as const,
        error_reason: (error as Error).message,
      };
      expect(isTransientFailure(result)).toBe(true);
      expect(shouldCacheResult(result)).toBe(false);
    } finally {
      lease.release();
      updateProviderConnectionLimits([]);
    }
  });

  it('releases a probe when its work throws', async () => {
    await expect(withProviderProbe('failed', async () => { throw new Error('Probe failed'); })).rejects.toThrow('Probe failed');
    const lease = connections.tryAcquireProbe('failed');
    expect(lease).not.toBeNull();
    lease?.release();
  });

  it('uses only positive integer limits from provider settings', () => {
    updateProviderConnectionLimits([
      { id: 'limited', max_connections: ' 2 ' },
      { id: 'fractional', max_connections: '1.5' },
      { id: 'unset', max_connections: '0' },
    ]);
    const leases = [
      connections.acquirePlayback('limited', 'main').lease,
      connections.acquirePlayback('fractional', 'slot2').lease,
      connections.acquirePlayback('unset', 'slot3').lease,
    ];
    try {
      const snapshot = connections.snapshot();
      expect(snapshot.limited.limit).toBe(2);
      expect(snapshot.fractional.limit).toBeNull();
      expect(snapshot.unset.limit).toBeNull();
    } finally {
      for (const lease of leases) lease.release();
      updateProviderConnectionLimits([]);
    }
  });
});
