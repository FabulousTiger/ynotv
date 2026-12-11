import { useEffect } from 'react';
import { useSourceVersion } from '../contexts/SourceVersionContext';
import { loadProviderLimits } from '../services/providerLimits';

/** Keeps the connection manager's per-provider limits in step with the sources; mount once near the app root. */
export function useProviderLimitSync(): void {
  const { version } = useSourceVersion();
  useEffect(() => {
    let stale = false;
    void (async () => {
      if (!window.storage) return;
      const result = await window.storage.getSources();
      if (!stale && result.data) await loadProviderLimits(result.data);
    })();
    return () => { stale = true; };
  }, [version]);
}
