import { useEffect, useState } from 'react';
import type { Source } from '@ynotv/core';
import { useSourceVersion } from '../contexts/SourceVersionContext';
import { resolveProviderColor } from '../services/providerStyle';
import { displaySourceName } from '../services/slotTarget';

const LOCAL_COLOR = '#94a3b8';
type ProviderSource = Pick<Source, 'id' | 'name'> & Partial<Pick<Source, 'enabled' | 'display_order' | 'tag_color'>>;

export function buildProviderStyles(sources: readonly ProviderSource[]) {
  const enabled = sources.filter(source => source.enabled !== false && source.id !== 'local');
  enabled.sort((a, b) =>
    (a.display_order ?? Number.MAX_SAFE_INTEGER) - (b.display_order ?? Number.MAX_SAFE_INTEGER)
    || a.name.localeCompare(b.name)
    || a.id.localeCompare(b.id)
  );
  const names = new Map(enabled.map(source => [source.id, source.name]));
  const overrides = Object.fromEntries(enabled.map(source => [source.id, source.tag_color]));
  const ids = enabled.map(source => source.id);

  return {
    nameFor(sourceId: string): string | null {
      return sourceId === 'local' ? 'Local' : displaySourceName(sourceId, names);
    },
    colorFor(sourceId: string): string {
      return sourceId === 'local' ? LOCAL_COLOR : resolveProviderColor(sourceId, overrides, ids);
    },
  };
}

export type ProviderStyles = ReturnType<typeof buildProviderStyles>;
export const defaultProviderStyles = buildProviderStyles([]);
let cachedStyles = defaultProviderStyles;
let cachedVersion = -1;
let pending: { version: number; styles: Promise<ProviderStyles | null> } | undefined;

export function useProviderStyles(): ProviderStyles {
  const { version } = useSourceVersion();
  const [styles, setStyles] = useState(cachedStyles);

  useEffect(() => {
    if (cachedVersion === version) {
      setStyles(cachedStyles);
      return;
    }
    if (!window.storage) return;

    if (pending?.version !== version) {
      const request = window.storage.getSources().then(({ data }) => data ? buildProviderStyles(data) : null);
      pending = { version, styles: request };
    }

    const request = pending.styles;
    let active = true;
    request.then(result => {
      if (pending?.styles === request) {
        pending = undefined;
        if (result) {
          cachedStyles = result;
          cachedVersion = version;
        }
      }
      if (active && result) setStyles(result);
    }, error => {
      if (pending?.styles === request) pending = undefined;
      if (active) console.warn('[useProviderStyles] Failed to load sources:', error);
    });
    return () => { active = false; };
  }, [version]);

  return styles;
}
