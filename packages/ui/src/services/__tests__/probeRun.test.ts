import { expect, it } from 'vitest';
import { createProbeRun, drainCancelled, type ProbeRun } from '../probeRun';

it('drainCancelled waits for probes of cancelled runs and ignores live runs and rejections', async () => {
  const cancelledRun = createProbeRun();
  const liveRun = createProbeRun();
  const inFlight = new Map<Promise<unknown>, ProbeRun>();
  let finishCancelled!: () => void;
  const cancelledProbe = new Promise<void>((resolve) => { finishCancelled = resolve; });
  const failingProbe = Promise.reject(new Error('boom'));
  const neverEnding = new Promise<void>(() => {});
  inFlight.set(cancelledProbe, cancelledRun);
  inFlight.set(failingProbe, cancelledRun);
  inFlight.set(neverEnding, liveRun);
  cancelledRun.cancel();

  const order: string[] = [];
  const drained = drainCancelled(inFlight).then(() => order.push('drained'));
  await Promise.resolve();
  order.push('before-finish');
  finishCancelled();
  await drained;
  expect(order).toEqual(['before-finish', 'drained']);
});

it('drops a cancelled run’s late writes while allowing writes from a new run', async () => {
  const run = createProbeRun();
  const writes: string[] = [];
  const late = Promise.resolve().then(() => run.guard(() => writes.push('late result')));
  expect(run.cancelled).toBe(false);
  run.cancel();
  run.cancel();
  const next = createProbeRun();
  expect(next.id).toBeGreaterThan(run.id);
  expect(next.guard(() => writes.push('new result'))).toBe(1);
  expect(await late).toBeUndefined();
  expect(run.cancelled).toBe(true);
  expect(writes).toEqual(['new result']);
});
