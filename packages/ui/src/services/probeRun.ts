export interface ProbeRun {
  id: number;
  cancel(): void;
  readonly cancelled: boolean;
  guard<T>(fn: () => T): T | undefined;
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
