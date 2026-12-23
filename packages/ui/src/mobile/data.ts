// Data access for the touch UI: runs the paged SQL from logic.ts against the
// shared SQLite database and exposes small React hooks.
import { useCallback, useEffect, useRef, useState } from 'react';
import { rawQuery } from '../db/db-operations';
import { useUIStore } from '../stores/uiStore';
import type { Source } from '@ynotv/core';
import { useMobileStore } from './store';
import {
  buildCategoryList, buildChannelCount, buildChannelPage, buildProgramsQuery, groupPrograms,
  type ChannelFilter, type MobileChannel, type ProgramSlot, type SqlQuery,
} from './logic';

export async function run<T = Record<string, unknown>>(q: SqlQuery): Promise<T[]> {
  try {
    return ((await rawQuery(q.sql, q.params as any[])) ?? []) as T[];
  } catch (e) {
    console.error('[mobile] query failed', e);
    return [];
  }
}

export async function loadSources(): Promise<Source[]> {
  const res = await window.storage?.getSources();
  return ((res?.data ?? []) as Source[]).slice().sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0));
}

/** Enabled sources; reloads whenever a sync finishes or sources change. */
export function useSources(): Source[] | null {
  const version = useDataVersion();
  const [sources, setSources] = useState<Source[] | null>(null);
  useEffect(() => {
    let live = true;
    loadSources().then((s) => live && setSources(s));
    return () => { live = false; };
  }, [version]);
  return sources;
}

export function useEnabledSourceIds(): string[] | null {
  const sources = useSources();
  if (!sources) return null;
  return sources.filter((s) => s.enabled !== false && s.type !== 'epg').map((s) => s.id);
}

/** Bumps when data may have changed: a sync ends (auto or manual) or the user edits sources. */
export function useDataVersion(): number {
  const local = useMobileStore((s) => s.dataVersion);
  const syncing = useUIStore((s) => s.channelSyncing || s.vodSyncing);
  const [ended, setEnded] = useState(0);
  const was = useRef(syncing);
  useEffect(() => {
    if (was.current && !syncing) setEnded((n) => n + 1);
    was.current = syncing;
  }, [syncing]);
  return local + ended;
}

export interface MobileCategory {
  category_id: string;
  source_id: string;
  name: string;
  channel_count?: number | null;
}

export function useCategories(sourceIds: string[] | null): MobileCategory[] {
  const version = useDataVersion();
  const [cats, setCats] = useState<MobileCategory[]>([]);
  const key = sourceIds?.join('|');
  useEffect(() => {
    if (!sourceIds) return;
    let live = true;
    run<MobileCategory>(buildCategoryList(sourceIds)).then((r) => live && setCats(r));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, version]);
  return cats;
}

export interface PagedList<T> {
  /** Identifies what is listed (not how fresh it is); the view scrolls to top when it changes. */
  resetKey: string | null;
  total: number | null;
  get(index: number): T | undefined;
  /** Load the pages covering [start, end]. */
  ensure(start: number, end: number): void;
}

/* moved to COMMENTS.md (was line 86) */
export function usePagedList<T>(
  key: string | null,
  count: () => Promise<number>,
  page: (offset: number, limit: number) => Promise<T[]>,
  version: number,
  pageSize = 100,
): PagedList<T> {
  const [counted, setCounted] = useState<{ key: string | null; n: number | null }>({ key: null, n: null });
  const [, setTick] = useState(0);
  const newCache = (pages: Map<number, T[]>) => ({ key, version, pages, stale: new Set(pages.keys()), loading: new Set<number>() });
  const cache = useRef<ReturnType<typeof newCache> | null>(null);
  const fns = useRef({ count, page });
  fns.current = { count, page };

  // Reset during render, so child effects never ask for pages of the old key.
  // A new version keeps the old rows on screen until their replacements arrive.
  if (!cache.current || cache.current.key !== key) cache.current = newCache(new Map());
  else if (cache.current.version !== version) cache.current = newCache(cache.current.pages);

  useEffect(() => {
    if (key === null) return;
    const c = cache.current;
    fns.current.count().then((n) => { if (cache.current === c) setCounted({ key, n }); });
  }, [key, version]);
  const total = counted.key === key ? counted.n : null;

  const ensure = useCallback((start: number, end: number) => {
    const c = cache.current;
    if (key === null || !c || c.key !== key) return;
    for (let p = Math.floor(Math.max(0, start) / pageSize); p <= Math.floor(Math.max(0, end) / pageSize); p++) {
      if ((c.pages.has(p) && !c.stale.has(p)) || c.loading.has(p)) continue;
      c.loading.add(p);
      fns.current.page(p * pageSize, pageSize).then((rows) => {
        c.loading.delete(p);
        if (cache.current !== c) return;
        c.pages.set(p, rows);
        c.stale.delete(p);
        // Keep memory bounded: hold at most 12 pages around the latest one.
        if (c.pages.size > 12) {
          const far = [...c.pages.keys()].sort((a, b) => Math.abs(b - p) - Math.abs(a - p));
          for (const k of far.slice(0, c.pages.size - 12)) c.pages.delete(k);
        }
        setTick((t) => t + 1);
      });
    }
  }, [key, version, pageSize]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const get = useCallback((index: number) => cache.current?.pages.get(Math.floor(index / pageSize))?.[index % pageSize], [pageSize, key]);
  return { resetKey: key, total, get, ensure };
}

export function filterKey(filter: ChannelFilter): string {
  return JSON.stringify(filter);
}

export function useChannelList(filter: ChannelFilter | null, sourceIds: string[] | null): PagedList<MobileChannel> {
  const version = useDataVersion();
  const key = filter && sourceIds ? `${filterKey(filter)}#${sourceIds.join('|')}` : null;
  return usePagedList<MobileChannel>(
    key,
    async () => {
      if (!filter || !sourceIds) return 0;
      if (filter.kind === 'ids') return filter.ids.length;
      const r = await run<{ n: number }>(buildChannelCount(filter, sourceIds));
      return Number(r[0]?.n ?? 0);
    },
    async (offset, limit) => {
      if (!filter || !sourceIds) return [];
      const rows = await run<MobileChannel>(buildChannelPage(filter, sourceIds, offset, limit));
      if (filter.kind !== 'ids') return rows;
      // Keep the caller's order (recent list is newest first).
      const byId = new Map(rows.map((r) => [r.stream_id, r]));
      return filter.ids.slice(offset, offset + limit).map((id) => byId.get(id)).filter(Boolean) as MobileChannel[];
    },
    version,
  );
}

export async function fetchChannelAt(filter: ChannelFilter, sourceIds: string[], index: number): Promise<MobileChannel | undefined> {
  if (filter.kind === 'ids') {
    const id = filter.ids[index];
    if (!id) return undefined;
    return (await run<MobileChannel>(buildChannelPage({ kind: 'ids', ids: [id] }, sourceIds, 0, 1)))[0];
  }
  return (await run<MobileChannel>(buildChannelPage(filter, sourceIds, index, 1)))[0];
}

export async function countChannels(filter: ChannelFilter, sourceIds: string[]): Promise<number> {
  if (filter.kind === 'ids') return filter.ids.length;
  const r = await run<{ n: number }>(buildChannelCount(filter, sourceIds));
  return Number(r[0]?.n ?? 0);
}

/* moved to COMMENTS.md (was line 179) */
const programCache = new Map<string, { at: number; slots: ProgramSlot[] }>();
const programWaiters = new Set<() => void>();

export function usePrograms(streamIds: string[], hours: number, max: number): Map<string, ProgramSlot[]> {
  const [, setTick] = useState(0);
  const key = streamIds.join('|');
  useEffect(() => {
    const now = Date.now();
    const missing = streamIds.filter((id) => {
      const c = programCache.get(`${hours}:${max}:${id}`);
      return !c || now - c.at > 60_000;
    });
    const wake = () => setTick((t) => t + 1);
    programWaiters.add(wake);
    if (missing.length) {
      run(buildProgramsQuery(missing, now, now + hours * 3600_000)).then((rows) => {
        const grouped = groupPrograms(rows, Date.now(), max);
        for (const id of missing) programCache.set(`${hours}:${max}:${id}`, { at: Date.now(), slots: grouped.get(id) ?? [] });
        programWaiters.forEach((w) => w());
      });
    }
    const timer = setInterval(wake, 60_000);
    return () => { programWaiters.delete(wake); clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, hours, max]);
  const out = new Map<string, ProgramSlot[]>();
  for (const id of streamIds) out.set(id, programCache.get(`${hours}:${max}:${id}`)?.slots ?? []);
  return out;
}
