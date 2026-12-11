import type { ConnectionManager, Lease } from './connectionManager';
import { createProbeRun, type ProbeRun } from './probeRun';
import type { ProbeChannelInput, ProbeChannelResult } from './stream-probe';

export class ProviderProbeQueue {
  readonly run = createProbeRun();
  readonly total: number;
  completed = 0;
  private readonly queues = new Map<string, ProbeChannelInput[]>();
  private wave: { run: ProbeRun; inputs: ProbeChannelInput[]; results: Map<string, ProbeChannelResult> } | undefined;
  private paused = false;
  private wake?: () => void;

  constructor(inputs: ProbeChannelInput[], private readonly manager: ConnectionManager) {
    this.total = inputs.length;
    for (const input of inputs) {
      const queue = this.queues.get(input.source_id) ?? [];
      queue.push(input);
      this.queues.set(input.source_id, queue);
    }
    for (const queue of this.queues.values()) queue.reverse();
  }

  get pending() { return this.total - this.completed; }
  get hasQueued() { return this.queues.size > 0; }
  get isPaused() { return this.paused; }
  get buffered() { return [...(this.wave?.results.values() ?? [])]; }

  pause() { this.paused = true; }
  resume() {
    this.paused = false;
    this.wake?.();
  }
  cancel() {
    this.run.cancel();
    this.preempt();
  }
  preempt() {
    this.wave?.run.cancel();
    this.wake?.();
  }
  async waitUntilResumed(run: ProbeRun) {
    while (this.paused && !this.run.cancelled && !run.cancelled) {
      await new Promise<void>((resolve) => { this.wake = resolve; });
    }
    this.wake = undefined;
  }

  async nextWave(
    run: ProbeRun,
    concurrency: number,
    onPreempt: () => Promise<void>,
    onWaiting: (inputs: ProbeChannelInput[]) => void,
  ) {
    const inputs: ProbeChannelInput[] = [];
    const leases: Lease[] = [];
    this.wave = { run, inputs, results: new Map() };
    await this.waitUntilResumed(run);
    if (run.cancelled) return { inputs, leases };

    const take = (lease: Lease) => {
      const id = lease.providerId;
      const queue = this.queues.get(id)!;
      leases.push(lease);
      inputs.push(queue.pop()!);
      this.queues.delete(id);
      if (queue.length) this.queues.set(id, queue);
    };

    const blocked = new Set(this.queues.keys());
    for (const id of [...blocked]) {
      if (inputs.length >= concurrency || run.cancelled) break;
      const lease = this.manager.tryAcquireProbe(id, onPreempt);
      if (lease) {
        take(lease);
        blocked.delete(id);
      }
    }
    const reportWaiting = () => {
      const snapshot = this.manager.snapshot();
      onWaiting([...blocked].flatMap((id) => {
        const provider = snapshot[id];
        return provider && (provider.probing || !provider.free) ? this.queues.get(id) ?? [] : [];
      }));
    };
    reportWaiting();

    if (!leases.length && blocked.size && !run.cancelled) {
      const waiter = new AbortController();
      const abort = () => waiter.abort();
      run.signal.addEventListener('abort', abort, { once: true });
      let acquired = false;
      await Promise.all([...blocked].map(async (id) => {
        const lease = await this.manager.waitForProbeSlot(id, waiter.signal, onPreempt);
        if (!lease) return;
        if (acquired || run.cancelled) {
          lease.release();
          return;
        }
        acquired = true;
        take(lease);
        blocked.delete(id);
        waiter.abort();
      }));
      run.signal.removeEventListener('abort', abort);
      if (acquired) reportWaiting();
    }
    return { inputs, leases };
  }

  accepts(scanId: number, waveId: number) {
    return this.run.id === scanId && !this.run.cancelled &&
      this.wave?.run.id === waveId && !this.wave.run.cancelled;
  }

  buffer(scanId: number, waveId: number, results: ProbeChannelResult[]) {
    const wave = this.wave;
    if (!wave || !this.accepts(scanId, waveId)) return;
    for (const row of results) {
      if (wave.inputs.some((input) => input.source_id === row.source_id && input.stream_id === row.stream_id)) {
        wave.results.set(row.source_id, row);
      }
    }
  }

  finishWave(run: ProbeRun) {
    const wave = this.wave;
    if (!wave || wave.run !== run) return [];
    this.wave = undefined;
    if (run.cancelled && !this.run.cancelled) {
      for (const input of wave.inputs) {
        if (wave.results.has(input.source_id)) continue;
        const queue = this.queues.get(input.source_id) ?? [];
        queue.push(input);
        this.queues.delete(input.source_id);
        this.queues.set(input.source_id, queue);
      }
    }
    const results = [...wave.results.values()];
    this.completed += results.length;
    return results;
  }
}
