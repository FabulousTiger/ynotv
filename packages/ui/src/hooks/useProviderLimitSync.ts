import { useEffect } from 'react';
import { useSourceVersion } from '../contexts/SourceVersionContext';
import { dbEvents } from '../db/sqlite-adapter';
import { loadProviderLimits } from '../services/providerLimits';

type Subscribe = (table: string, listener: () => void) => () => void;

/**
 * Runs `reload` now and again whenever `sourcesMeta` changes (a sync stores the provider-reported
 * connection limit there without bumping the source version). Returns the cleanup.
 */
export function watchProviderLimits(reload: (isStale: () => boolean) => void, subscribe: Subscribe): () => void {
  let stale = false;
  const isStale = () => stale;
  reload(isStale);
  const unsubscribe = subscribe('sourcesMeta', () => reload(isStale));
  return () => {
    stale = true;
    unsubscribe();
  };
}

async function reloadLimits(isStale: () => boolean): Promise<void> {
  if (!window.storage) return;
  const result = await window.storage.getSources();
  if (!isStale() && result.data) await loadProviderLimits(result.data);
}

/** Keeps the connection manager's per-provider limits in step with the sources; mount once near the app root. */
export function useProviderLimitSync(): void {
  const { version } = useSourceVersion();
  useEffect(
    () => watchProviderLimits((isStale) => void reloadLimits(isStale), (table, fn) => dbEvents.subscribe(table, fn)),
    [version],
  );
}
