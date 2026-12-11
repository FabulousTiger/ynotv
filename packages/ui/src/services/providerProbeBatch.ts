import { connections, PROVIDER_IN_USE, type Lease } from './connectionManager';
import { createProbeRun, type ProbeRun } from './probeRun';
import { probeSlotError } from './providerProbe';
import {
  cancelChannelProbe, saveProbedMetadataToDb, startChannelProbe, type ProbeCallbacks, type ProbeChannelInput,
  type ProbeChannelResult, type ProbeOptions, type ProbeSessionController, type ProbeSummary,
} from './stream-probe';

let activeScan: Promise<void> | undefined;

export function startProviderProbeBatch(
  inputs: ProbeChannelInput[],
  options: ProbeOptions,
  callbacks: ProbeCallbacks,
  prepare: (input: ProbeChannelInput) => Promise<void>,
  onBlocked: (message: string) => void,
): Pick<ProbeSessionController, 'pause' | 'resume' | 'cancel'> {
  const run = createProbeRun();
  let native: ProbeSessionController | undefined;
  let cancellation: Promise<void> | undefined;
  let activeWave: ProbeRun | undefined;
  let paused = false;
  let resume: (() => void) | undefined;
  const reported = new Set<string>();
  const startedAt = Date.now();
  const summary: ProbeSummary = {
    total: 0, alive: 0, dead: 0, geoblocked: 0, drm: 0, placeholder: 0,
    quality_4k: 0, quality_1080p: 0, quality_720p: 0, quality_sd: 0,
    elapsed_ms: 0, health_score: 0,
  };
  let latencyTotal = 0;
  let latencyCount = 0;
  let total = inputs.length;
  const queues = new Map<string, ProbeChannelInput[]>();
  for (const input of inputs) {
    const queue = queues.get(input.source_id) ?? [];
    queue.push(input);
    queues.set(input.source_id, queue);
  }
  for (const queue of queues.values()) queue.reverse();

  function cancelNative() {
    if (native) cancellation ??= cancelChannelProbe().catch((err) => {
      console.error('[ProviderProbeBatch] Native cancellation failed:', err);
    });
  }

  function abort() {
    run.cancel();
    activeWave?.cancel();
    resume?.();
    cancelNative();
  }

  function report(message: string) {
    if (reported.has(message)) return;
    reported.add(message);
    onBlocked(message);
  }

  async function scan() {
    while (queues.size && !run.cancelled) {
      while (paused && !run.cancelled) await new Promise<void>((resolve) => { resume = resolve; });
      if (run.cancelled) break;

      const wave: ProbeChannelInput[] = [];
      const leases: Lease[] = [];
      const waveRun = createProbeRun();
      activeWave = waveRun;
      const preempted = new Set<string>();
      let finishDrain!: () => void;
      const drained = new Promise<void>((resolve) => { finishDrain = resolve; });

      try {
        // The native command owns one global session. Each wave takes one input per provider.
        for (const [id, queue] of [...queues]) {
          const lease = connections.tryAcquireProbe(id, () => {
            preempted.add(id);
            waveRun.cancel();
            resume?.();
            cancelNative();
            if (!run.cancelled) report(PROVIDER_IN_USE);
            return drained;
          });
          if (!lease) {
            report(probeSlotError(id));
            total -= queue.length;
            queues.delete(id);
            continue;
          }
          leases.push(lease);
          wave.push(queue.pop()!);
          queues.delete(id);
          if (queue.length) queues.set(id, queue);
          if (wave.length >= Math.max(1, options.concurrency ?? 1)) break;
        }
        if (wave.length === 0) break;
        await Promise.all(wave.map(prepare));
        while (paused && !waveRun.cancelled) await new Promise<void>((resolve) => { resume = resolve; });
        if (waveRun.cancelled) continue;

        let finish!: (result: ProbeSummary) => void;
        const finished = new Promise<ProbeSummary>((resolve) => { finish = resolve; });
        const batch: ProbeChannelResult[] = [];
        native = await startChannelProbe(wave, { ...options, auto_save_badges: false }, {
          onProgress(progress) {
            if (waveRun.cancelled) return;
            const elapsed_ms = Date.now() - startedAt;
            const current = summary.total + progress.current;
            const channels_per_sec = elapsed_ms > 0 ? current * 1000 / elapsed_ms : 0;
            callbacks.onProgress?.({
              ...progress, current, total, elapsed_ms, channels_per_sec,
              alive: summary.alive + progress.alive,
              dead: summary.dead + progress.dead,
              geoblocked: summary.geoblocked + progress.geoblocked,
              drm: summary.drm + progress.drm,
              placeholder: summary.placeholder + progress.placeholder,
              eta_secs: channels_per_sec > 0 ? Math.ceil((total - current) / channels_per_sec) : undefined,
            });
          },
          onBatch: (results) => batch.push(...results),
          onFinished: finish,
        }, waveRun);
        if (waveRun.cancelled) cancelNative();
        else if (paused) await native.pause().catch(console.error);
        const result = await finished;
        native.cleanup();
        native = undefined;
        await cancellation;
        if (waveRun.cancelled) continue;
        for (const lease of leases) lease.release();
        if (options.auto_save_badges !== false) {
          await saveProbedMetadataToDb(batch, waveRun).catch(console.error);
        }
        if (waveRun.cancelled) continue;
        if (batch.length) callbacks.onBatch?.(batch);
        for (const key of ['total', 'alive', 'dead', 'geoblocked', 'drm', 'placeholder',
          'quality_4k', 'quality_1080p', 'quality_720p', 'quality_sd'] as const) {
          summary[key] += result[key];
        }
        if (result.avg_latency_ms != null) {
          latencyTotal += result.avg_latency_ms * result.alive;
          latencyCount += result.alive;
        }
      } catch (err) {
        if (!waveRun.cancelled) throw err;
      } finally {
        native?.cleanup();
        native = undefined;
        cancellation = undefined;
        activeWave = undefined;
        for (const lease of leases) lease.release();
        finishDrain();
        if (!run.cancelled && preempted.size) {
          for (const input of wave) {
            const queue = queues.get(input.source_id) ?? [];
            if (preempted.has(input.source_id)) {
              total -= queue.length + 1;
              queues.delete(input.source_id);
            } else {
              queue.push(input);
              queues.set(input.source_id, queue);
            }
          }
        }
      }
    }
  }

  const done = (activeScan ?? Promise.resolve()).then(scan).catch((err) => {
    if (!run.cancelled) callbacks.onError?.(String(err));
  }).finally(() => {
    if (activeScan === done) activeScan = undefined;
    summary.elapsed_ms = Date.now() - startedAt;
    summary.avg_latency_ms = latencyCount > 0 ? Math.round(latencyTotal / latencyCount) : undefined;
    const { alive, quality_4k, quality_1080p, quality_720p, quality_sd, avg_latency_ms } = summary;
    const liveness = summary.total ? alive / summary.total : 0;
    const quality = alive ? (quality_4k + quality_1080p * 0.9 + quality_720p * 0.7 + quality_sd * 0.3) / alive : 0;
    const latency = avg_latency_ms == null ? 0 : Math.max(0, 1 - avg_latency_ms / 1200);
    summary.health_score = Math.round((liveness * 0.5 + quality * 0.3 + latency * 0.2) * 100) / 10;
    callbacks.onFinished?.(summary);
  });
  activeScan = done;

  return {
    async pause() {
      paused = true;
      await native?.pause();
    },
    async resume() {
      paused = false;
      resume?.();
      await native?.resume();
    },
    async cancel() {
      abort();
      await done;
    },
  };
}
