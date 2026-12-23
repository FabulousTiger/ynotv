export type LeasePurpose = 'main' | 'slot2' | 'slot3' | 'slot4' | 'probe';
type PlaybackPurpose = Exclude<LeasePurpose, 'probe'>;
type OnPreempt = () => void | Promise<void>;

export interface Lease {
  readonly id: string;
  readonly providerId: string;
  readonly purpose: LeasePurpose;
  readonly streamId?: string;
  release(): void;
}

type Snapshot = Record<string, {
  limit: number | null;
  playing: Array<{ purpose: PlaybackPurpose; streamId?: string }>;
  probing: boolean;
  free: boolean;
}>;

interface ProbeWaiter {
  grant(lease: Lease): void;
  onPreempt?: OnPreempt;
}

export interface ConnectionManager {
  acquirePlayback(providerId: string, purpose: PlaybackPurpose, streamId?: string): {
    lease: Lease; preempted: Lease[]; conflict: boolean;
  };
  getPlayback(purpose: PlaybackPurpose): Lease | undefined;
  swapLeases(purposeA: PlaybackPurpose, purposeB: PlaybackPurpose): void;
  tryAcquireProbe(providerId: string, onPreempt?: OnPreempt): Lease | null;
  waitForProbeSlot(providerId: string, signal?: AbortSignal, onPreempt?: OnPreempt): Promise<Lease | null>;
  /** Set while a preempted probe still holds the provider connection; resolves when it lets go. */
  whenDrained(providerId: string): Promise<void> | undefined;
  snapshot(): Snapshot;
  subscribe(listener: () => void): () => void;
  refreshLimits(): void;
}

/** Longest playback waits for a preempted probe: playback wins even if a probe hangs. */
const DRAIN_WAIT_MS = 2000;

export function createConnectionManager({ limitFor }: { limitFor(providerId: string): number | null }): ConnectionManager {
  const playback = new Map<PlaybackPurpose, Lease>();
  const probes = new Map<string, { lease: Lease; onPreempt?: OnPreempt }>();
  const draining = new Map<string, Promise<void>>();
  const waiters = new Map<string, Set<ProbeWaiter>>();
  const listeners = new Set<() => void>();
  let snapshot: Snapshot = {};
  let nextId = 0;

  const playingFor = (providerId: string) => [...playback.entries()].filter(([, lease]) => lease.providerId === providerId);
  const isProbing = (providerId: string) => probes.has(providerId) || draining.has(providerId);
  const hasCapacity = (providerId: string) => {
    const limit = limitFor(providerId);
    return limit === null || playingFor(providerId).length < limit;
  };
  const canProbe = (providerId: string) => !isProbing(providerId) && hasCapacity(providerId);

  function publish() {
    const ids = new Set([...playback.values()].map((lease) => lease.providerId));
    for (const id of probes.keys()) ids.add(id);
    for (const id of draining.keys()) ids.add(id);
    snapshot = Object.fromEntries([...ids].map((id) => {
      const limit = limitFor(id);
      const playing = playingFor(id).map(([purpose, { streamId }]) => ({ purpose, streamId }));
      const probing = isProbing(id);
      return [id, { limit, playing, probing, free: limit === null || playing.length + Number(probing) < limit }];
    }));
    for (const listener of listeners) listener();
  }

  function makeProbe(providerId: string, onPreempt?: OnPreempt): Lease {
    const lease: Lease = {
      id: String(++nextId), providerId, purpose: 'probe',
      release() {
        if (probes.get(providerId)?.lease !== lease) return;
        probes.delete(providerId);
        advance(providerId);
        publish();
      },
    };
    probes.set(providerId, { lease, onPreempt });
    return lease;
  }

  function advance(providerId: string) {
    const waiter = waiters.get(providerId)?.values().next().value;
    if (waiter && canProbe(providerId)) waiter.grant(makeProbe(providerId, waiter.onPreempt));
  }

  function tryAcquireProbe(providerId: string, onPreempt?: OnPreempt) {
    if (!canProbe(providerId) || waiters.has(providerId)) return null;
    const lease = makeProbe(providerId, onPreempt);
    publish();
    return lease;
  }

  function preempt(providerId: string): Lease[] {
    const probe = probes.get(providerId);
    if (!probe || hasCapacity(providerId)) return [];
    probes.delete(providerId);
    let settle!: () => void;
    draining.set(providerId, new Promise<void>((resolve) => { settle = resolve; }));
    try {
      const pending = probe.onPreempt?.();
      if (pending) {
        const finish = () => {
          draining.delete(providerId);
          settle();
          advance(providerId);
          publish();
        };
        void pending.then(finish, finish);
        return [probe.lease];
      }
    } catch (err) {
      console.error('[ConnectionManager] Probe preemption failed:', err);
    }
    draining.delete(providerId);
    settle();
    return [probe.lease];
  }

  function putPlayback(purpose: PlaybackPurpose, providerId: string, streamId: string | undefined, id = String(++nextId)) {
    const lease: Lease = {
      id, providerId, purpose, streamId,
      release() {
        if (playback.get(purpose) !== lease) return;
        playback.delete(purpose);
        advance(providerId);
        publish();
      },
    };
    playback.set(purpose, lease);
    return lease;
  }

  return {
    acquirePlayback(providerId, purpose, streamId) {
      const previous = playback.get(purpose);
      playback.delete(purpose);
      const conflict = !hasCapacity(providerId);
      const lease = putPlayback(purpose, providerId, streamId);
      const preempted = preempt(providerId);
      if (previous) advance(previous.providerId);
      publish();
      return { lease, preempted, conflict };
    },
    getPlayback: (purpose) => playback.get(purpose),
    swapLeases(purposeA, purposeB) {
      if (purposeA === purposeB) return;
      const a = playback.get(purposeA);
      const b = playback.get(purposeB);
      if (!a && !b) return;
      playback.delete(purposeA);
      playback.delete(purposeB);
      if (a) putPlayback(purposeB, a.providerId, a.streamId, a.id);
      if (b) putPlayback(purposeA, b.providerId, b.streamId, b.id);
      publish();
    },
    tryAcquireProbe,
    whenDrained(providerId) {
      const drain = draining.get(providerId);
      if (!drain) return undefined;
      return new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, DRAIN_WAIT_MS);
        void drain.then(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    },
    waitForProbeSlot(providerId, signal, onPreempt) {
      if (signal?.aborted) return Promise.resolve(null);
      const lease = tryAcquireProbe(providerId, onPreempt);
      if (lease) return Promise.resolve(lease);
      return new Promise((resolve) => {
        const queue = waiters.get(providerId) ?? new Set<ProbeWaiter>();
        const settle = (value: Lease | null) => {
          signal?.removeEventListener('abort', abort);
          queue.delete(waiter);
          if (queue.size === 0) waiters.delete(providerId);
          resolve(value);
        };
        const abort = () => settle(null);
        const waiter: ProbeWaiter = { grant: settle, onPreempt };
        queue.add(waiter);
        waiters.set(providerId, queue);
        signal?.addEventListener('abort', abort, { once: true });
      });
    },
    snapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    refreshLimits() {
      for (const id of probes.keys()) preempt(id);
      for (const id of waiters.keys()) advance(id);
      publish();
    },
  };
}

let limits = new Map<string, number>();
export const connections = createConnectionManager({ limitFor: (id) => limits.get(id) ?? null });

export function updateProviderConnectionLimits(sources: ReadonlyArray<{ id: string; max_connections?: string | number | null }>) {
  limits = new Map();
  for (const source of sources) {
    const limit = Number(source.max_connections);
    if (Number.isSafeInteger(limit) && limit > 0) limits.set(source.id, limit);
  }
  connections.refreshLimits();
}

export const PROVIDER_IN_USE = 'Provider in use by playback';
