import { connections, PROVIDER_IN_USE } from './connectionManager';
import { createProbeRun, type ProbeRun } from './probeRun';

export function probeSlotError(providerId: string): string {
  const state = connections.snapshot()[providerId];
  if (state && state.limit !== null && state.playing.length >= state.limit) return PROVIDER_IN_USE;
  return 'Probe already running for this provider';
}

export async function withProviderProbe<T>(
  providerId: string,
  probe: (run: ProbeRun) => Promise<T>,
  parent?: ProbeRun,
): Promise<T> {
  const run = createProbeRun();
  let preempted = false;
  let pending: Promise<T> | undefined;
  const onPreempt = () => {
    preempted = true;
    run.cancel();
    return pending?.then(() => undefined, () => undefined);
  };
  const lease = parent
    ? await connections.waitForProbeSlot(providerId, parent.signal, onPreempt)
    : connections.tryAcquireProbe(providerId, onPreempt);
  if (!lease) throw new Error(parent?.cancelled ? 'Probe run cancelled' : probeSlotError(providerId));

  const cancel = () => run.cancel();
  parent?.signal.addEventListener('abort', cancel, { once: true });
  try {
    if (parent?.cancelled) cancel();
    if (run.cancelled) throw new Error('Probe run cancelled');
    pending = probe(run);
    const result = await pending;
    if (run.cancelled) throw new Error('Probe run cancelled');
    return result;
  } catch (err) {
    if (preempted) throw new Error(PROVIDER_IN_USE);
    throw err;
  } finally {
    parent?.signal.removeEventListener('abort', cancel);
    lease.release();
  }
}
