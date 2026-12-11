import { connections, PROVIDER_IN_USE, type Lease } from './connectionManager';
import { createProbeRun } from './probeRun';
import { probeSlotError } from './providerProbe';
import { ProviderProbeQueue } from './providerProbeQueue';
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
  onWaiting: (inputs: ProbeChannelInput[]) => void,
): Pick<ProbeSessionController, 'pause' | 'resume' | 'cancel'> {
  const queue = new ProviderProbeQueue(inputs, connections);
  const { run, total } = queue;
  let native: ProbeSessionController | undefined;
  let cancellation: Promise<void> | undefined;
  const reported = new Set<string>();
  const startedAt = Date.now();
  const summary: ProbeSummary = {
    total: 0, alive: 0, dead: 0, geoblocked: 0, drm: 0, placeholder: 0,
    quality_4k: 0, quality_1080p: 0, quality_720p: 0, quality_sd: 0,
    elapsed_ms: 0, health_score: 0,
  };
  let latencyTotal = 0;
  let latencyCount = 0;

  function cancelNative() {
    if (native) cancellation ??= cancelChannelProbe().catch((err) => {
      console.error('[ProviderProbeBatch] Native cancellation failed:', err);
    });
  }

  function report(message: string) {
    if (reported.has(message)) return;
    reported.add(message);
    onBlocked(message);
  }

  async function scan() {
    publishProgress();
    while (queue.hasQueued && !run.cancelled) {
      const waveRun = createProbeRun();
      let leases: Lease[] = [];
      let finishDrain!: () => void;
      const drained = new Promise<void>((resolve) => { finishDrain = resolve; });

      try {
        const wave = await queue.nextWave(waveRun, Math.max(1, options.concurrency ?? 1), () => {
          queue.preempt();
          cancelNative();
          if (!run.cancelled) report(PROVIDER_IN_USE);
          return drained;
        }, (waiting) => {
          if (run.cancelled) return;
          onWaiting(waiting);
          for (const id of new Set(waiting.map((input) => input.source_id))) report(probeSlotError(id));
        });
        leases = wave.leases;
        await queue.waitUntilResumed(waveRun);
        if (waveRun.cancelled) continue;
        const prepared = await Promise.allSettled(wave.inputs.map(async (input) => prepare(input)));
        const failure = prepared.find((result) => result.status === 'rejected');
        if (failure) throw failure.reason;
        await queue.waitUntilResumed(waveRun);
        if (waveRun.cancelled) continue;

        let finish!: () => void;
        const finished = new Promise<void>((resolve) => { finish = resolve; });
        const scanId = run.id;
        const waveId = waveRun.id;
        native = await startChannelProbe(wave.inputs, { ...options, auto_save_badges: false }, {
          onProgress(progress) {
            if (queue.accepts(scanId, waveId)) publishProgress(progress.active_stream_name);
          },
          onBatch: (results) => {
            if (!queue.accepts(scanId, waveId)) return;
            queue.buffer(scanId, waveId, results);
            publishProgress();
          },
          onFinished: finish,
        }, waveRun);
        if (waveRun.cancelled) cancelNative();
        else if (queue.isPaused) await native.pause().catch(console.error);
        await finished;
        await cancellation;
      } catch (err) {
        if (!waveRun.cancelled) throw err;
      } finally {
        native?.cleanup();
        native = undefined;
        cancellation = undefined;
        const batch = queue.finishWave(waveRun);
        for (const lease of leases) lease.release();
        finishDrain();
        recordBatch(batch);
        publishProgress();
        if (batch.length && options.auto_save_badges !== false && !run.cancelled) {
          await saveProbedMetadataToDb(batch, run).catch(console.error);
        }
      }
    }
  }

  function recordBatch(batch: ProbeChannelResult[]) {
    if (!batch.length) return;
    summary.total += batch.length;
    for (const row of batch) {
      if (row.status !== 'pending' && row.status !== 'probing') summary[row.status] += 1;
      if (row.status !== 'alive') continue;
      if (row.latency_ms != null) {
        latencyTotal += row.latency_ms;
        latencyCount += 1;
      }
      if (row.quality_label === '4K') summary.quality_4k += 1;
      else if (row.quality_label === '1080p') summary.quality_1080p += 1;
      else if (row.quality_label === '720p') summary.quality_720p += 1;
      else if (row.quality_label) summary.quality_sd += 1;
    }
    callbacks.onBatch?.(batch);
  }

  function publishProgress(active_stream_name?: string) {
    const elapsed_ms = Date.now() - startedAt;
    const buffered = queue.buffered;
    const counts = {
      alive: summary.alive, dead: summary.dead, geoblocked: summary.geoblocked,
      drm: summary.drm, placeholder: summary.placeholder,
    };
    for (const { status } of buffered) {
      if (status !== 'pending' && status !== 'probing') counts[status] += 1;
    }
    const current = summary.total + buffered.length;
    const channels_per_sec = elapsed_ms > 0 ? current * 1000 / elapsed_ms : 0;
    callbacks.onProgress?.({
      ...counts, current, total, elapsed_ms, channels_per_sec, active_stream_name,
      eta_secs: channels_per_sec > 0 ? Math.ceil((total - current) / channels_per_sec) : undefined,
    });
  }

  const done = (activeScan ?? Promise.resolve()).then(scan).catch((err) => {
    if (!run.cancelled) callbacks.onError?.(String(err));
  }).finally(() => {
    if (activeScan === done) activeScan = undefined;
    onWaiting([]);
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
      queue.pause();
      await native?.pause().catch(console.error);
    },
    async resume() {
      queue.resume();
      await native?.resume().catch(console.error);
    },
    async cancel() {
      queue.cancel();
      cancelNative();
      await done;
    },
  };
}
