import { describe, expect, it, vi } from 'vitest';
import { createConnectionManager } from '../connectionManager';
import { createProbeRun } from '../probeRun';
import { ProviderProbeQueue } from '../providerProbeQueue';
import type { ProbeChannelInput, ProbeChannelResult } from '../stream-probe';

const input = (source_id: string, stream_id = source_id): ProbeChannelInput => ({
  source_id, stream_id, name: stream_id, url: 'https://example.test/live',
});
const alive = (row: ProbeChannelInput): ProbeChannelResult => ({ ...row, status: 'alive' });
const manager = () => createConnectionManager({ limitFor: () => 1 });
const noPreempt = async () => {};
const noWaiting = () => {};

describe('provider probe queue', () => {
  it('starts a blocked provider after the quick probe releases', async () => {
    const connections = manager();
    const quick = connections.tryAcquireProbe('a')!;
    const row = input('a');
    const queue = new ProviderProbeQueue([row], connections);
    const run = createProbeRun();
    const waiting = vi.fn();
    const wave = queue.nextWave(run, 1, noPreempt, waiting);

    await Promise.resolve();
    expect(waiting).toHaveBeenLastCalledWith([row]);
    expect(queue.pending).toBe(1);
    quick.release();
    const { inputs, leases } = await wave;
    expect(inputs).toEqual([row]);
    expect(waiting).toHaveBeenLastCalledWith([]);
    leases[0].release();
  });

  it('scans free providers while playback blocks other rows and keeps the original total', async () => {
    const connections = manager();
    const { lease } = connections.acquirePlayback('a', 'main');
    const blocked = input('a');
    const free = input('b');
    const queue = new ProviderProbeQueue([blocked, free], connections);
    const run = createProbeRun();
    const waiting = vi.fn();
    const wave = await queue.nextWave(run, 2, noPreempt, waiting);
    expect(wave.inputs).toEqual([free]);
    expect(waiting).toHaveBeenLastCalledWith([blocked]);
    queue.buffer(queue.run.id, run.id, [alive(free)]);
    expect(queue.finishWave(run)).toEqual([alive(free)]);
    wave.leases[0].release();
    expect([queue.total, queue.completed, queue.pending]).toEqual([2, 1, 1]);
    lease.release();
    const next = await queue.nextWave(createProbeRun(), 2, noPreempt, waiting);
    expect(next.inputs).toEqual([blocked]);
    next.leases[0].release();
  });

  it('keeps finished rows on Stop and ignores late results', async () => {
    const a = input('a');
    const b = input('b');
    const queue = new ProviderProbeQueue([a, b], manager());
    const run = createProbeRun();
    const wave = await queue.nextWave(run, 2, noPreempt, noWaiting);
    queue.buffer(queue.run.id, run.id, [alive(a)]);
    queue.cancel();
    queue.buffer(queue.run.id, run.id, [alive(b)]);
    expect(queue.finishWave(run)).toEqual([alive(a)]);
    expect(queue.pending).toBe(1);
    expect(queue.hasQueued).toBe(false);
    wave.leases.forEach((lease) => lease.release());
  });

  it('ignores callbacks with a previous scan or wave ID', async () => {
    const row = input('a');
    const queue = new ProviderProbeQueue([row], manager());
    const oldRun = createProbeRun();
    const run = createProbeRun();
    const wave = await queue.nextWave(run, 1, noPreempt, noWaiting);
    queue.buffer(oldRun.id, run.id, [alive(row)]);
    queue.buffer(queue.run.id, oldRun.id, [alive(row)]);
    expect(queue.finishWave(run)).toEqual([]);
    wave.leases[0].release();
  });

  it('pauses wave admission and resumes pending work', async () => {
    const connections = manager();
    const row = input('a');
    const queue = new ProviderProbeQueue([row], connections);
    queue.pause();
    const wave = queue.nextWave(createProbeRun(), 1, noPreempt, noWaiting);
    await Promise.resolve();
    expect(connections.snapshot()).toEqual({});
    queue.resume();
    const { inputs, leases } = await wave;
    expect(inputs).toEqual([row]);
    leases[0].release();
  });

  it('cancels a provider wait without taking a lease after release', async () => {
    const connections = manager();
    const { lease } = connections.acquirePlayback('a', 'main');
    const queue = new ProviderProbeQueue([input('a')], connections);
    const waiting = vi.fn();
    const wave = queue.nextWave(createProbeRun(), 1, noPreempt, waiting);
    await Promise.resolve();
    expect(waiting).toHaveBeenCalledOnce();
    queue.cancel();
    expect(await wave).toEqual({ inputs: [], leases: [] });
    lease.release();
    expect(connections.snapshot()).toEqual({});
  });

  it('requeues unfinished preempted work and preserves completed rows', async () => {
    const connections = manager();
    const a = input('a');
    const b = input('b');
    const anotherA = input('a', 'another');
    const queue = new ProviderProbeQueue([a, b, anotherA], connections);
    const run = createProbeRun();
    const wave = await queue.nextWave(run, 2, async () => { queue.preempt(); }, noWaiting);
    queue.buffer(queue.run.id, run.id, [alive(b)]);
    const { lease } = connections.acquirePlayback('a', 'main');
    queue.buffer(queue.run.id, run.id, [alive(a)]);
    expect(queue.finishWave(run)).toEqual([alive(b)]);
    wave.leases.forEach((held) => held.release());
    expect([queue.total, queue.completed, queue.pending]).toEqual([3, 1, 2]);
    lease.release();
    const next = await queue.nextWave(createProbeRun(), 2, noPreempt, noWaiting);
    expect(next.inputs).toEqual([a]);
    next.leases[0].release();
  });
});
