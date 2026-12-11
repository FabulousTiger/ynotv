export interface ProbeRun {
  id: number;
  cancel(): void;
  readonly cancelled: boolean;
  guard<T>(fn: () => T): T | undefined;
}

/** Wait for probes that belong to cancelled runs, so a restart never overlaps them. */
export async function drainCancelled(inFlight: Map<Promise<unknown>, ProbeRun>): Promise<void> {
  const draining = [...inFlight].filter(([, owner]) => owner.cancelled).map(([probe]) => probe);
  if (draining.length > 0) await Promise.allSettled(draining);
}

let nextId = 0;

export function createProbeRun(): ProbeRun {
  let cancelled = false;
  return {
    id: ++nextId,
    cancel() {
      cancelled = true;
    },
    get cancelled() {
      return cancelled;
    },
    guard(fn) {
      if (!cancelled) return fn();
    },
  };
}
