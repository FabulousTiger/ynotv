import { db } from '../db';
import { updateProviderConnectionLimits } from './connectionManager';

type LimitValue = string | number | null | undefined;

function positive(value: LimitValue): number | null {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * Effective connection limit per source: the stored `sourcesMeta` value (provider-reported, or the
 * manual override SourcesTab copies there) wins, `source.max_connections` is the fallback. Unknown
 * or "0" (unlimited) yields no entry.
 */
export function mergeProviderLimits(
  sources: ReadonlyArray<{ id: string; max_connections?: LimitValue }>,
  metas: ReadonlyArray<{ source_id: string; max_connections?: LimitValue }>,
): Array<{ id: string; max_connections: number }> {
  const metaLimit = new Map(metas.map((m) => [m.source_id, positive(m.max_connections)]));
  const merged: Array<{ id: string; max_connections: number }> = [];
  for (const source of sources) {
    const limit = metaLimit.get(source.id) ?? positive(source.max_connections);
    if (limit !== null) merged.push({ id: source.id, max_connections: limit });
  }
  return merged;
}

/** Reload limits into the connection manager (sources from the Tauri store, metadata from SQLite). */
export async function loadProviderLimits(sources: ReadonlyArray<{ id: string; max_connections?: LimitValue }>): Promise<void> {
  let metas: Array<{ source_id: string; max_connections?: LimitValue }> = [];
  try {
    metas = await db.sourcesMeta.toArray();
  } catch (err) {
    console.warn('[ProviderLimits] Could not read sourcesMeta, using source settings only:', err);
  }
  updateProviderConnectionLimits(mergeProviderLimits(sources, metas));
}
