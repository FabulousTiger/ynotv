import { db, type StoredChannel } from '../../db';
import { buildSearchQueryClauses } from '../../utils/searchNormalization';
import { useLeagueSearchConfigStore } from '../../stores/leagueSearchConfigStore';
import { useUIStore } from '../../stores/uiStore';
import type { SportsEvent } from '@ynotv/core';
import { rankEventStreams } from './eventStreamSearch';
import { NEAR_KICKOFF_TTL_MS as NEAR_KICKOFF_LISTING_TTL_MS, listingMaxAge } from './tvListings';
import type { RankedChannel } from './streamRanking';

export type { RankedChannel };

interface CacheEntry {
  channels: RankedChannel[];
  expiresAt: number;
}

const LISTED_TTL_MS = 3 * 60 * 60 * 1000;
const UNLISTED_TTL_MS = 20 * 60 * 1000;

const NEAR_KICKOFF_TTL_MS = 15 * 60 * 1000;

/** How long a result stays valid: hours with a TV listing, 20 minutes without, 15 minutes around kick-off (channels change). */
export function streamCacheTtl(channels: RankedChannel[], kickoff?: number, now = Date.now()): number {
  const ttl = channels.some((c) => c.matchReason?.startsWith('TV ')) ? LISTED_TTL_MS : UNLISTED_TTL_MS;
  return kickoff !== undefined && Number.isFinite(kickoff) && listingMaxAge(kickoff, now) === NEAR_KICKOFF_LISTING_TTL_MS
    ? Math.min(ttl, NEAR_KICKOFF_TTL_MS)
    : ttl;
}

const kickoffOf = (event?: SportsEvent) => (event?.startTime ? new Date(event.startTime).getTime() : undefined);

/** Event part of a cache key: the id plus the kick-off, so a moved fixture is searched again. */
export function eventCacheKey(event: Pick<SportsEvent, 'id' | 'startTime'>): string {
  const t = event.startTime ? new Date(event.startTime).getTime() : '';
  return `${event.id}@${t}`;
}

// In-memory cache for game streams, cleared when sources re-sync.
const streamSearchCache = new Map<string, CacheEntry>();

export function getCachedGameStreams(cacheKey: string): RankedChannel[] | null {
  const entry = streamSearchCache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    streamSearchCache.delete(cacheKey);
    return null;
  }
  return entry.channels;
}

// Results ranked before the football guide answered: kept a minute, so the next search gets the guide.
const withoutGuide = new WeakSet<RankedChannel[]>();
const GUIDE_MISSED_TTL_MS = 60 * 1000;

export function setCachedGameStreams(cacheKey: string, channels: RankedChannel[], event?: SportsEvent): void {
  const ttl = withoutGuide.has(channels) ? GUIDE_MISSED_TTL_MS : streamCacheTtl(channels, kickoffOf(event));
  streamSearchCache.set(cacheKey, { channels, expiresAt: Date.now() + ttl });
}

export function clearCachedGameStreams(): void {
  streamSearchCache.clear();
}

// Invalidate stream search cache whenever a source sync completes so fresh channels/EPG are queried
if (typeof window !== 'undefined') {
  useUIStore.subscribe((state, prev) => {
    if (prev.channelSyncing && !state.channelSyncing) {
      clearCachedGameStreams();
    }
  });
}

// Background prefetch queue: runs 1 game search at a time with 60ms polite yielding.
// Priority items (e.g. phone-remote requests) are served ahead of background prefetches,
// and callers can await their item's completion instead of firing-and-forgetting.
interface PrefetchItem {
  eventId: string;
  query: string | string[];
  leagueId: string;
  limit: number;
  priority: boolean;
  event?: SportsEvent;
  resolve: (channels: RankedChannel[]) => void;
}

let isPrefetching = false;
const prefetchQueue: PrefetchItem[] = [];
const queuedSearches = new Map<string, Promise<RankedChannel[]>>();

export const prefetchKey = (eventId: string, query: string | string[], leagueId: string, event?: SportsEvent) =>
  `${event ? eventCacheKey(event) : eventId}_${Array.isArray(query) ? query.join('||') : query}_${leagueId}`;

// Fire-and-forget background prefetch (desktop sports sidebar).
export function queuePrefetchGameStreams(
  eventId: string,
  query: string | string[],
  leagueId: string,
  limit = 15,
  event?: SportsEvent
): void {
  const key = prefetchKey(eventId, query, leagueId, event);
  if (getCachedGameStreams(key) || queuedSearches.has(key)) return;
  enqueueGameStreamSearch(eventId, query, leagueId, limit, false, event);
}

/**
 * Returns streams for a single game, running the search through the serialized prefetch
 * queue so concurrent callers (e.g. the phone remote's sports list) never flood the
 * database with parallel full-EPG scans. Searches always run at the shared limit (15)
 * so cache keys align across callers; the result is sliced to `limit` for this caller.
 */
export function getGameStreamsForEvent(
  eventId: string,
  query: string | string[],
  leagueId: string,
  opts?: { limit?: number; priority?: boolean; event?: SportsEvent }
): Promise<RankedChannel[]> {
  const limit = opts?.limit ?? 15;
  const priority = opts?.priority ?? false;
  const key = prefetchKey(eventId, query, leagueId, opts?.event);

  const cached = getCachedGameStreams(key);
  if (cached) return Promise.resolve(cached.slice(0, limit));

  const existing = queuedSearches.get(key);
  if (existing) return existing.then((channels) => channels.slice(0, limit));

  return enqueueGameStreamSearch(eventId, query, leagueId, 15, priority, opts?.event).then((channels) =>
    channels.slice(0, limit)
  );
}

function enqueueGameStreamSearch(
  eventId: string,
  query: string | string[],
  leagueId: string,
  limit: number,
  priority: boolean,
  event?: SportsEvent
): Promise<RankedChannel[]> {
  const key = prefetchKey(eventId, query, leagueId, event);
  const promise = new Promise<RankedChannel[]>((resolve) => {
    prefetchQueue.push({ eventId, query, leagueId, limit, priority, event, resolve });
  });
  queuedSearches.set(key, promise);
  processPrefetchQueue();
  return promise;
}

async function processPrefetchQueue(): Promise<void> {
  if (isPrefetching) return;
  isPrefetching = true;

  while (prefetchQueue.length > 0) {
    // If a channel sync is currently running, pause and wait for it to complete
    if (useUIStore.getState().channelSyncing) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      continue;
    }

    // Serve priority (e.g. phone-remote) requests before background prefetches
    const priorityIndex = prefetchQueue.findIndex((item) => item.priority);
    const item = prefetchQueue.splice(priorityIndex === -1 ? 0 : priorityIndex, 1)[0];
    if (!item) break;

    const cacheKey = prefetchKey(item.eventId, item.query, item.leagueId, item.event);
    let results = getCachedGameStreams(cacheKey);
    if (!results) {
      try {
        results = await searchGameStreams(item.query, item.leagueId, item.limit, item.event);
        setCachedGameStreams(cacheKey, results, item.event);
      } catch (err) {
        console.error('[gameStreamSearcher] Background prefetch failed for', item.eventId, err);
        results = [];
      }
    }
    item.resolve(results);
    queuedSearches.delete(cacheKey);

    // Yield 60ms between game searches so database and UI thread remain silky smooth
    await new Promise((resolve) => setTimeout(resolve, 60));
  }

  isPrefetching = false;
}

/**
 * Searches local channels database and EPG programs for matching matchup query or queries,
 * scoped to the league's search configuration (sources and categories) if set.
 */
export async function searchGameStreams(
  query: string | string[],
  leagueId?: string,
  limit = 20,
  event?: SportsEvent
): Promise<RankedChannel[]> {
  const rawQueries = Array.isArray(query) ? query : [query];
  const cleanQueries = rawQueries
    .map((q) => q.replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((q) => q.length > 0);

  if (cleanQueries.length === 0) return [];

  const cacheKey = `${cleanQueries.join('||')}_${leagueId || 'all'}_${limit}${event ? `_ev${eventCacheKey(event)}` : ''}`;
  const cached = getCachedGameStreams(cacheKey);
  if (cached) {
    return cached;
  }

  try {
    const sourcesResult = window.storage ? await window.storage.getSources() : { data: [] };
    const allEnabledSources =
      sourcesResult.data?.filter((s: any) => s.enabled !== false).map((s: any) => s.id) || [];

    if (allEnabledSources.length === 0) return [];

    // Retrieve league search configuration if leagueId is provided
    let searchConfig = null;
    if (leagueId) {
      await useLeagueSearchConfigStore.getState().ensureLoaded();
      searchConfig = useLeagueSearchConfigStore.getState().getConfig(leagueId);
    }

    // Filter sources based on league search config
    let targetSourceIds = allEnabledSources;
    if (searchConfig?.sourceIds && searchConfig.sourceIds.length > 0) {
      targetSourceIds = allEnabledSources.filter((id) => searchConfig.sourceIds.includes(id));
      if (targetSourceIds.length === 0) return [];
    }

    const sourcePlaceholders = targetSourceIds.map(() => '?').join(',');

    // Filter categories based on league search config
    let targetCategoryIds: string[] = [];
    if (searchConfig?.categoryIds && searchConfig.categoryIds.length > 0) {
      targetCategoryIds = searchConfig.categoryIds;
    } else {
      const enabledCategoryRows = await db.query<{ category_id: string | number }>(
        `SELECT category_id FROM categories WHERE source_id IN (${sourcePlaceholders}) AND (enabled IS NULL OR enabled != 0)`,
        targetSourceIds
      );
      targetCategoryIds = enabledCategoryRows.map((r) => String(r.category_id));
    }

    if (targetCategoryIds.length === 0) return [];

    const categoryPlaceholders = targetCategoryIds.map(() => '?').join(',');

    // Build multi-query OR clauses for channels and programs
    const channelClauses: string[] = [];
    const channelParams: string[] = [];
    const programClauses: string[] = [];
    const programParams: string[] = [];

    for (const q of cleanQueries) {
      const chClause = buildSearchQueryClauses('c.name', q);
      if (chClause.sql) {
        channelClauses.push(`(${chClause.sql})`);
        channelParams.push(...chClause.params);
      }
      const progClause = buildSearchQueryClauses('p.title', q);
      if (progClause.sql) {
        programClauses.push(`(${progClause.sql})`);
        programParams.push(...progClause.params);
      }
    }

    if (channelClauses.length === 0 && programClauses.length === 0) return [];

    const nowIso = new Date().toISOString();
    const mergedMap = new Map<string, StoredChannel>();
    // With a fixture the ranking drops separators, copies and stale event rows, so fetch more.
    const sqlLimit = event ? Math.max(limit, 200) : limit;

    if (channelClauses.length > 0) {
      const wordLikeClauses = channelClauses.join(' OR ');
      const channelMatches = await db.query<StoredChannel>(
        // EXISTS after the name test: the category JSON is only read for rows whose name matches.
        `SELECT c.* FROM channels c WHERE (${wordLikeClauses}) AND c.source_id IN (${sourcePlaceholders}) AND (c.enabled IS NULL OR c.enabled != 0) AND EXISTS (SELECT 1 FROM json_each(c.category_ids) AS cat WHERE cat.value IN (${categoryPlaceholders})) LIMIT ${sqlLimit}`,
        [...channelParams, ...targetSourceIds, ...targetCategoryIds]
      );
      for (const ch of channelMatches) mergedMap.set(ch.stream_id, ch);
    }

    if (programClauses.length > 0) {
      const progLikeClauses = programClauses.join(' OR ');
      const programMatches = await db.query<StoredChannel>(
        `SELECT DISTINCT c.* FROM channels c INNER JOIN programs p ON p.stream_id = c.stream_id CROSS JOIN json_each(c.category_ids) AS cat WHERE (${progLikeClauses}) AND p.end > ? AND c.source_id IN (${sourcePlaceholders}) AND (c.enabled IS NULL OR c.enabled != 0) AND cat.value IN (${categoryPlaceholders}) LIMIT ${sqlLimit}`,
        [...programParams, nowIso, ...targetSourceIds, ...targetCategoryIds]
      );
      for (const ch of programMatches) mergedMap.set(ch.stream_id, ch);
    }

    // With a fixture, rank by TV listings, EPG around kick-off and default rights holders.
    const report: { guideMissed?: boolean } = {};
    const results: RankedChannel[] = event
      ? await rankEventStreams(event, Array.from(mergedMap.values()), { sourceIds: targetSourceIds, categoryIds: targetCategoryIds }, limit, undefined, { report })
      : Array.from(mergedMap.values()).slice(0, limit);
    if (report.guideMissed) withoutGuide.add(results);
    setCachedGameStreams(cacheKey, results, event);
    return results;
  } catch (err) {
    console.error('[gameStreamSearcher] Stream search error:', err);
    return [];
  }
}
