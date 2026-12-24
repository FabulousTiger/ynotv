import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { StoredChannel } from '../db';
import { mergeEffectiveResults } from '../services/probeCache';
import { createProbeRun, drainCancelled, type ProbeRun } from '../services/probeRun';
import { planProbeQueues, queuedProgress } from '../services/probeRunPlan';
import { withProviderProbe } from '../services/providerProbe';
import { quickProbeChannel, type ProbeChannelResult } from '../services/stream-probe';
import { useProbeCacheStore } from '../stores/probeCacheStore';

type Results = Record<string, ProbeChannelResult>;

interface ProbeRunOptions {
  enabled?: boolean;
  onFinished?: (effective: Results, total: number) => void;
  /** A new key (another search or match) cancels the running probe and clears its results. */
  resetKey?: string;
}

export function useProbeRun(channels: StoredChannel[], { enabled = true, onFinished, resetKey }: ProbeRunOptions = {}) {
  const [results, setResults] = useState<Results>({});
  const [activeChannels, setActiveChannels] = useState<StoredChannel[] | null>(null);
  const [probingIds, setProbingIds] = useState<Record<string, true>>({});
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [endedAt, setEndedAt] = useState<number | null>(null);
  const [currentName, setCurrentName] = useState('');
  const [queuedIds, setQueuedIds] = useState<string[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const runRef = useRef<ProbeRun | null>(null);
  const bulkRunRef = useRef<ProbeRun | null>(null);
  const inFlightRef = useRef(new Map<Promise<ProbeChannelResult>, ProbeRun>());
  const resultsRef = useRef<Results>({});
  const cacheEntries = useProbeCacheStore((state) => state.entries);
  const running = activeChannels !== null;

  useEffect(() => {
    resultsRef.current = {};
    setResults({});
    setActiveChannels(null);
    setProbingIds({});
    setCurrentName('');
    setStartedAt(null);
    setEndedAt(null);
    setQueuedIds([]);
    return () => {
      runRef.current?.cancel();
      bulkRunRef.current = null;
    };
  }, [enabled, resetKey]);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  const probeOne = useCallback(async (channel: StoredChannel, run: ProbeRun) => {
    const inFlight = inFlightRef.current;
    await drainCancelled(inFlight);
    if (run.cancelled) return;

    setProbingIds((prev) => ({ ...prev, [channel.stream_id]: true }));
    setCurrentName(channel.name);
    const probe = withProviderProbe(channel.source_id, (work) => quickProbeChannel(channel, { run: work }), run);
    inFlight.set(probe, run);
    let result: ProbeChannelResult;
    try {
      result = await probe;
    } catch (err) {
      result = {
        stream_id: channel.stream_id,
        source_id: channel.source_id,
        name: channel.name,
        url: '',
        status: 'dead',
        error_reason: err instanceof Error ? err.message : String(err),
      };
    } finally {
      inFlight.delete(probe);
    }
    run.guard(() => {
      useProbeCacheStore.getState().record(result, channel.source_name);
      resultsRef.current = { ...resultsRef.current, [channel.stream_id]: result };
      setResults(resultsRef.current);
      setProbingIds((prev) => {
        const next = { ...prev };
        delete next[channel.stream_id];
        return next;
      });
    });
  }, []);

  // `order` puts channels first (visible rows, one copy per station); the rest follow in list order.
  const start = useCallback(async (order?: StoredChannel[]) => {
    if (!enabled || bulkRunRef.current || channels.length === 0) return;
    const listed = new Set(channels.map((channel) => channel.stream_id));
    // A click handler passed straight through hands over its event, not a list.
    const first = (Array.isArray(order) ? order : []).filter((channel) => listed.has(channel.stream_id));
    const firstIds = new Set(first.map((channel) => channel.stream_id));
    const runChannels = [...first, ...channels.filter((channel) => !firstIds.has(channel.stream_id))];
    runRef.current?.cancel();
    const run = createProbeRun();
    runRef.current = bulkRunRef.current = run;
    const begun = Date.now();
    resultsRef.current = {};
    setResults({});
    setProbingIds({});
    setCurrentName('');
    setStartedAt(begun);
    setNow(begun);
    setEndedAt(null);
    setActiveChannels(channels);

    const { queues, total } = planProbeQueues(runChannels, useProbeCacheStore.getState().entries, begun);
    setQueuedIds([...queues.values()].flat().map((channel) => channel.stream_id));
    const runQueue = async (queue: StoredChannel[]) => {
      for (const channel of queue) {
        if (run.cancelled) return;
        await probeOne(channel, run);
      }
    };
    try {
      await Promise.all(Array.from(queues.values(), runQueue));
    } finally {
      run.guard(() => {
        bulkRunRef.current = null;
        setActiveChannels(null);
        setProbingIds({});
        const ended = Date.now();
        setEndedAt(ended);
        onFinished?.(mergeEffectiveResults(channels, resultsRef.current, useProbeCacheStore.getState().entries, ended), total);
      });
    }
  }, [channels, enabled, onFinished, probeOne]);

  const stop = useCallback(() => {
    runRef.current?.cancel();
    bulkRunRef.current = null;
    setActiveChannels(null);
    setProbingIds({});
    setEndedAt(Date.now());
  }, []);

  const reprobe = useCallback((channel: StoredChannel) => {
    if (!enabled) return;
    if (!runRef.current || runRef.current.cancelled) runRef.current = createProbeRun();
    void probeOne(channel, runRef.current);
  }, [enabled, probeOne]);

  const clearCache = useCallback(() => {
    useProbeCacheStore.getState().clearCache();
    resultsRef.current = {};
    setResults({});
  }, []);

  const trackedChannels = activeChannels ?? channels;
  const effective = useMemo(
    () => mergeEffectiveResults(trackedChannels, results, cacheEntries, Date.now()),
    [trackedChannels, results, cacheEntries]
  );
  const elapsedSec = startedAt === null ? 0 : ((endedAt ?? now) - startedAt) / 1000;
  const queued = useMemo(() => queuedProgress(queuedIds, results), [queuedIds, results]);

  return {
    effective, probingIds, running, startedAt, endedAt, currentName, elapsedSec,
    queuedDone: queued.done, queuedTotal: queued.total,
    doneCount: Object.keys(effective).length, total: trackedChannels.length, start, stop, reprobe, clearCache,
  };
}
