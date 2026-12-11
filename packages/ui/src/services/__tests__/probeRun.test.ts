import { expect, it } from 'vitest';
import { createProbeRun } from '../probeRun';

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
