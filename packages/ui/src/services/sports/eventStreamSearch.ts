// Database side of the fixture search: gathers candidate channels (legacy hits, listed and
// default broadcaster channels, EPG titles naming the teams around kick-off), loads their
// programmes with timeshift and title overrides applied, and hands them to rankCandidates.

import type { SportsEvent } from '@ynotv/core';
import { db, type StoredChannel } from '../../db';
import { dbEvents } from '../../db/sqlite-adapter';
import { parseCategoryIds } from './teamChannelMatcher';
import { foldName, pairAliases, teamAliases, likePatternsFor } from './teamNames';
import { CLUB_CONTEXT_LIKES, clubChannelMatcher } from './clubChannels';
import { getEventListings, type EventListing } from './tvListings';
import {
  BROADCASTER_OVERRIDES_PREF,
  type BroadcasterTables,
  broadcastersForListingName,
  channelNameForms,
  mergeBroadcasterTables,
  normaliseListingName,
  parseBroadcasterOverrides,
} from './broadcasters';
import { rankCandidates, regionOrder, withLanguageReserve, type Candidate, type RankEvent, type RankedChannel, type WindowProgram } from './streamRanking';
import { addStationCountry, channelTag, parseChannelLabel, type StationCountries } from './channelLabels';
import { broadcasterForChannel } from './broadcasters';
import { GUIDE_CHANNELS, footballGuideMatches, guideChannelFor, type GuideOptions } from './footballGuide';

export interface SearchScope {
  sourceIds: string[];
  categoryIds: string[];
}

const HOUR = 60 * 60 * 1000;
const MAX_CANDIDATES = 600;
const MAX_PRESELECT = 8000;
const MAX_PER_EXTRA_COUNTRY = 80;
const ID_BATCH = 200;

let tablesPromise: Promise<BroadcasterTables> | null = null;

/** Broadcaster tables with the user's overrides (pref 'sports_broadcaster_overrides', JSON). */
export function loadBroadcasterTables(): Promise<BroadcasterTables> {
  if (!tablesPromise) {
    tablesPromise = db.prefs
      .get(BROADCASTER_OVERRIDES_PREF)
      .then((p: any) => mergeBroadcasterTables(parseBroadcasterOverrides(p?.value)))
      .catch(() => mergeBroadcasterTables(null));
  }
  return tablesPromise;
}

export function resetBroadcasterTables(): void {
  tablesPromise = null;
}

function inList(n: number): string {
  return Array.from({ length: n }, () => '?').join(',');
}

// Effective start/end after source + channel timeshift, as in the EPG editor query.
const SHIFT = `(IFNULL(sm.epg_timeshift_hours, 0) + IFNULL(co.timeshift_hours, 0))`;
const EFFECTIVE = (col: 'start' | 'end') =>
  `COALESCE(o.${col}, CASE WHEN ${SHIFT} = 0 THEN p.${col} ELSE strftime('%Y-%m-%dT%H:%M:%SZ', p.${col}, CAST(${SHIFT} * 60 AS INTEGER) || ' minutes') END)`;

async function maxShiftHours(): Promise<number> {
  try {
    const rows = await db.query<{ s: number | null; c: number | null }>(
      `SELECT (SELECT MAX(ABS(IFNULL(epg_timeshift_hours, 0))) FROM sourcesMeta) AS s,
              (SELECT MAX(ABS(IFNULL(timeshift_hours, 0))) FROM epg_channel_overrides) AS c`
    );
    return Math.min(48, Number(rows[0]?.s || 0) + Number(rows[0]?.c || 0));
  } catch {
    return 0;
  }
}

function scopeSql(scope: SearchScope): { sql: string; params: string[] } {
  return {
    sql: `c.source_id IN (${inList(scope.sourceIds.length)}) AND (c.enabled IS NULL OR c.enabled != 0)
      AND EXISTS (SELECT 1 FROM json_each(c.category_ids) cat WHERE cat.value IN (${inList(scope.categoryIds.length)}))`,
    params: [...scope.sourceIds, ...scope.categoryIds],
  };
}

// LIKE patterns for a folded channel name, wide enough for "SKY SPORT", "TV3+" and "TV 3 +"; the name parser decides.
function namePatterns(name: string): string[] {
  const wide = (n: string) => `%${n.replace(/ plus\b/g, '%').replace(/sports\b/g, 'sport%').replace(/\s+/g, '_')}%`;
  return [...new Set([wide(name), wide(name.replace(/^tv3\b/, 'tv 3'))])];
}

// Channels of the given broadcasters. LIKE only pre-selects ("%v_sport%" also hits "TV SPORT"),
// so rows are checked with the name parser before the candidate cap, nearest country first.
async function broadcasterChannels(
  familyIds: Set<string>,
  tables: BroadcasterTables,
  scope: SearchScope,
  categoryNames: Map<string, string>,
  listedBases: Set<string> = new Set()
): Promise<StoredChannel[]> {
  const families = tables.broadcasters.filter((b) => familyIds.has(b.id));
  // One pre-select per user country and one for the rest, so US lookalikes can't use up the row cap.
  const groups = [...tables.countries.map((c) => families.filter((b) => b.country === c)), families.filter((b) => !tables.countries.includes(b.country))];
  const s = scopeSql(scope);
  const rows: StoredChannel[] = [];
  const seenIds = new Set<string>();
  for (const group of groups) {
    const patterns = [...new Set(group.flatMap((b) => b.channelPatterns))];
    if (patterns.length === 0) continue;
    const likes: string[] = [];
    const params: string[] = [];
    for (const p of patterns) {
      for (const like of namePatterns(p)) {
        likes.push('c.name LIKE ?', 'c.alias LIKE ?');
        params.push(like, like);
      }
    }
    const found = await db.query<StoredChannel>(
      `SELECT c.* FROM channels c WHERE (${likes.join(' OR ')}) AND ${s.sql} LIMIT ${MAX_PRESELECT}`,
      [...params, ...s.params]
    );
    for (const ch of found) {
      if (!seenIds.has(ch.stream_id)) {
        seenIds.add(ch.stream_id);
        rows.push(ch);
      }
    }
  }
  if (rows.length === 0) return [];
  const rankOf = regionOrder(tables.countries);
  const kept: { ch: StoredChannel; rank: number; country: string; listed: boolean }[] = [];
  for (const ch of rows) {
    const first = parseCategoryIds(ch.category_ids as any)[0];
    const label = parseChannelLabel(ch.name, first ? categoryNames.get(first) : undefined, ch.epg_channel_id);
    if (label.kind !== 'live') continue;
    const b = broadcasterForChannel(label.base, tables, label.regions);
    if (!b || !familyIds.has(b.id) || (label.regions.length > 0 && !label.regions.includes(b.country))) continue;
    kept.push({ ch, rank: rankOf(label.regions[0] || b.country), country: b.country, listed: listedBases.has(label.base) });
  }
  // A channel named exactly as listed ("US: NBC HD") is kept before the broadcaster's other channels.
  kept.sort((a, b) => Number(b.listed) - Number(a.listed));
  // The user's countries share the main cap; each other country gets its own, so UK lookalikes never crowd out NZ or ZA.
  const main = kept.filter((k) => tables.countries.includes(k.country)).sort((a, b) => a.rank - b.rank || Number(b.listed) - Number(a.listed)).slice(0, MAX_CANDIDATES);
  const perCountry = new Map<string, number>();
  const extra = kept.filter((k) => {
    if (tables.countries.includes(k.country)) return false;
    const n = perCountry.get(k.country) ?? 0;
    perCountry.set(k.country, n + 1);
    return n < MAX_PER_EXTRA_COUNTRY;
  });
  return [...main, ...extra].map((k) => k.ch);
}

// Channels named after the match ("SVC 04: 15:00 Alpha vs Beta 26/12") or after one of its clubs. The plain
// name search misses other spellings of the teams, so they are fetched here; the ranking checks date and order.
async function teamNamedChannels(ev: RankEvent, scope: SearchScope, categoryNames: Map<string, string>): Promise<StoredChannel[]> {
  const patterns = (name: string, short?: string, names = teamAliases) => {
    const loose = /[^\x00-\x7f]/.test(name) ? 4 : 6; // LIKE does not fold accents, so "Köln" needs its vowels open
    const aliases = names(name, short).flatMap((a) => (a.length >= loose ? likePatternsFor(a) : [`%${a.replace(/\s+/g, '%')}%`]));
    return [...new Set([...aliases, ...(/['’`]/.test(name) ? [`%${foldName(name.replace(/['’`]/g, ' ')).replace(/\s+/g, '%')}%`] : [])])];
  };
  const home = patterns(ev.home, ev.homeShort);
  const away = patterns(ev.away, ev.awayShort);
  const homePair = patterns(ev.home, ev.homeShort, pairAliases);
  const awayPair = patterns(ev.away, ev.awayShort, pairAliases);
  if (home.length === 0 || away.length === 0) return [];
  const any = (list: string[]) => `(${list.map(() => 'c.name LIKE ? OR c.alias LIKE ?').join(' OR ')})`;
  const twice = (list: string[]) => list.flatMap((p) => [p, p]);
  const s = scopeSql(scope);
  const select = (where: string, params: string[]) => db.query<StoredChannel>(
    `SELECT c.* FROM channels c WHERE ${where} AND ${s.sql} LIMIT ${MAX_PRESELECT}`, [...params, ...s.params]
  );
  const clubSide = clubChannelMatcher(ev);
  // A club channel has a league or football word in its name or category; asking for it here keeps "ROMANIA" out of the row cap.
  const context = CLUB_CONTEXT_LIKES.map(() => 'c.name LIKE ?').join(' OR ');
  const club = (list: string[]) => select(
    `(${list.map(() => 'c.name LIKE ?').join(' OR ')}) AND (${context} OR EXISTS (SELECT 1 FROM json_each(c.category_ids) cc
      JOIN categories k ON k.category_id = cc.value WHERE ${CLUB_CONTEXT_LIKES.map(() => 'k.category_name LIKE ?').join(' OR ')}))`,
    [...list, ...CLUB_CONTEXT_LIKES, ...CLUB_CONTEXT_LIKES]
  );
  const [both, ...either] = await Promise.all([
    select(`${any(homePair)} AND ${any(awayPair)}`, [...twice(homePair), ...twice(awayPair)]),
    ...(clubSide ? [club(home), club(away)] : []),
  ]);
  const clubs = either.flat().filter((ch) => {
    const first = parseCategoryIds(ch.category_ids as any)[0];
    const category = first ? categoryNames.get(first) : undefined;
    return clubSide!(ch.name, category, parseChannelLabel(ch.name, category, ch.epg_channel_id).regions) !== null;
  });
  return [...both, ...clubs];
}

interface ProgramRow { stream_id: string; title: string; start: string; end: string }

/** Programmes in [from, to] (effective times) for the given channels, or naming the teams when ids is null. */
async function windowPrograms(
  from: number,
  to: number,
  shiftH: number,
  opts: { streamIds?: string[]; titlePatterns?: string[]; scope: SearchScope }
): Promise<ProgramRow[]> {
  if (opts.streamIds) {
    if (opts.streamIds.length === 0) return [];
    // Batches keep the row cap per channel group, so many busy channels can't push one out.
    const out: ProgramRow[] = [];
    for (let i = 0; i < opts.streamIds.length; i += ID_BATCH) {
      out.push(...await windowProgramsOnce(from, to, shiftH, { ...opts, streamIds: opts.streamIds.slice(i, i + ID_BATCH) }));
    }
    return out;
  }
  return windowProgramsOnce(from, to, shiftH, opts);
}

async function windowProgramsOnce(
  from: number,
  to: number,
  shiftH: number,
  opts: { streamIds?: string[]; titlePatterns?: string[]; scope: SearchScope }
): Promise<ProgramRow[]> {
  // The raw range with the largest shift only narrows the scan; each row is then checked on its own shifted times.
  const rawFrom = new Date(from - shiftH * HOUR).toISOString();
  const rawTo = new Date(to + shiftH * HOUR).toISOString();
  const where: string[] = ['p.start < ?', 'p.end > ?', `${EFFECTIVE('start')} < ?`, `${EFFECTIVE('end')} > ?`, 'IFNULL(o.is_deleted, 0) = 0'];
  const params: string[] = [rawTo, rawFrom, new Date(to).toISOString(), new Date(from).toISOString()];
  let join = '';
  if (opts.streamIds) {
    where.push(`p.stream_id IN (${inList(opts.streamIds.length)})`);
    params.push(...opts.streamIds);
  } else if (opts.titlePatterns && opts.titlePatterns.length > 0) {
    const likes = opts.titlePatterns.map(() => '(p.title LIKE ? OR o.title LIKE ?)');
    where.push(`(${likes.join(' OR ')})`);
    for (const t of opts.titlePatterns) params.push(t, t);
    const s = scopeSql(opts.scope);
    join = 'INNER JOIN channels c ON c.stream_id = p.stream_id';
    where.push(s.sql);
    params.push(...s.params);
  } else {
    return [];
  }
  const synced = await db.query<ProgramRow>(
    `SELECT p.stream_id AS stream_id, COALESCE(o.title, p.title) AS title, ${EFFECTIVE('start')} AS start, ${EFFECTIVE('end')} AS end
     FROM programs p ${join}
     LEFT JOIN sourcesMeta sm ON sm.source_id = p.source_id
     LEFT JOIN epg_channel_overrides co ON co.stream_id = p.stream_id
     LEFT JOIN epg_program_overrides o ON o.id = p.id AND o.is_custom = 0
     WHERE ${where.join(' AND ')} LIMIT 6000`,
    params
  );
  let custom: ProgramRow[] = [];
  if (opts.streamIds) {
    custom = await db.query<ProgramRow>(
      `SELECT stream_id, title, start, end FROM epg_program_overrides
       WHERE is_custom = 1 AND IFNULL(is_deleted, 0) = 0 AND start < ? AND end > ? AND stream_id IN (${inList(opts.streamIds.length)})`,
      [new Date(to).toISOString(), new Date(from).toISOString(), ...opts.streamIds]
    ).catch(() => []);
  }
  return [...synced, ...custom];
}

function toWindowProgram(r: ProgramRow): WindowProgram | null {
  const start = Date.parse(r.start);
  const end = Date.parse(r.end);
  return Number.isFinite(start) && Number.isFinite(end) ? { title: r.title || '', start, end } : null;
}

export function listingCountries(event: SportsEvent, tables: BroadcasterTables): string[] {
  return event.league?.sport === 'soccer' ? tables.countries : [];
}

/** Countries read for the stream search: the user's order, then the English-speaking ones (match cards keep the first list). */
export function searchListingCountries(event: SportsEvent, tables: BroadcasterTables): string[] {
  return event.league?.sport === 'soccer' ? [...tables.countries, ...tables.englishCountries] : [];
}

// ESPN's short names for US networks ("USA Net", "Tele" for Telemundo).
const ESPN_NAMES: Record<string, string> = { 'usa net': 'USA Network', tele: 'Telemundo' };

/** ESPN's broadcasts are the US ones; they stand in for a US listing FotMob does not have. */
export function withEspnUsListing(listings: EventListing[], event: SportsEvent, tables: BroadcasterTables): EventListing[] {
  if (event.league?.sport !== 'soccer' || !tables.englishCountries.includes('us') || listings.some((l) => l.country === 'us')) return listings;
  const names = [...new Set((event.channels || []).map((c) => c?.name?.trim()).filter((n): n is string => Boolean(n)))]
    .map((n) => ESPN_NAMES[n.toLowerCase()] || n);
  return names.length > 0 ? [...listings, { country: 'us', broadcasters: names }] : listings;
}

// Extra time the search waits for the football guide once its own results are ready; a slower guide is skipped.
export const GUIDE_WAIT_MS = 1200;

// The lookup reads every channel of the scope, so its result is kept until the channels, categories or scope change.
let ownersCache: { key: string; channels: Promise<StoredChannel[]> } | null = null;
async function guideOwnerChannels(scope: SearchScope, categoryNames: Map<string, string>): Promise<StoredChannel[]> {
  const ids = [...new Set(scope.sourceIds)].sort();
  const key = `${await channelStateKey(ids, categoryNames)}#${[...scope.categoryIds].sort().join(',')}`;
  if (ownersCache?.key !== key) {
    const channels = readGuideOwnerChannels(scope, categoryNames);
    ownersCache = { key, channels };
    // A failed read is retried next time.
    channels.catch(() => { if (ownersCache?.channels === channels) ownersCache = null; });
  }
  return ownersCache.channels;
}

// Configured channels that may be football guide channels: by guide id prefix or by name (checked again by guideChannelFor).
async function readGuideOwnerChannels(scope: SearchScope, categoryNames: Map<string, string>): Promise<StoredChannel[]> {
  const idLikes = [...new Set(GUIDE_CHANNELS.flatMap((d) => d.guideIds.map((g) => `${g.toLowerCase().replace(/\.[a-z]{2}$/, '')}%`)))];
  // "SKY SPORT", "TV3+" and "TV 3 +" are spellings the parser reads as the guide's names.
  const spellings = (n: string) => [n, n.replace(/^tv3\b/, 'tv 3')].flatMap((s) => [s, s.replace(/ plus$/, ' +')]);
  const nameLikes = [...new Set(GUIDE_CHANNELS.flatMap((d) => d.names.flatMap(spellings).map((n) => `%${n.replace(/\bsports\b/, 'sport').replace(/\s+/g, '%')}%`)))];
  const s = scopeSql(scope);
  const rows = await db.query<StoredChannel>(
    `SELECT c.* FROM channels c WHERE (${[...idLikes.map(() => 'c.epg_channel_id LIKE ?'), ...nameLikes.map(() => 'c.name LIKE ?')].join(' OR ')})
     AND ${s.sql} LIMIT ${MAX_PRESELECT}`,
    [...idLikes, ...nameLikes, ...s.params]
  );
  return rows.filter((ch) => {
    const first = parseCategoryIds(ch.category_ids as any)[0];
    return guideChannelFor({ ...ch, categoryName: first ? categoryNames.get(first) : undefined }) !== null;
  });
}

/** Live football guide airings of the fixture on configured channels; never throws, [] when the guide has nothing. */
async function liveGuideHits(
  event: SportsEvent,
  scope: SearchScope,
  categoryNames: Map<string, string>,
  guide: GuideOptions
): Promise<{ hits: Map<string, string>; channels: StoredChannel[] }> {
  const empty = { hits: new Map<string, string>(), channels: [] as StoredChannel[] };
  if (event.league?.sport !== 'soccer') return empty;
  try {
    const owners = await guideOwnerChannels(scope, categoryNames);
    if (owners.length === 0) return empty;
    const fx = {
      start: new Date(event.startTime).getTime(), home: event.homeTeam.name, away: event.awayTeam.name,
      homeShort: event.homeTeam.shortName, awayShort: event.awayTeam.shortName,
    };
    const owned = owners.map((ch) => {
      const first = parseCategoryIds(ch.category_ids as any)[0];
      return { stream_id: ch.stream_id, name: ch.name, epg_channel_id: ch.epg_channel_id, categoryName: first ? categoryNames.get(first) : undefined };
    });
    const matches = await footballGuideMatches(fx, owned, guide);
    const hits = new Map<string, string>();
    // Only a live airing counts; replays, highlights and studio shows never do.
    for (const m of matches) if (m.live && !hits.has(m.stream_id)) hits.set(m.stream_id, m.title);
    return { hits, channels: owners.filter((ch) => hits.has(ch.stream_id)) };
  } catch {
    return empty;
  }
}

export interface RankOptions {
  /** Football guide fetch options, or false to leave the guide out. */
  guide?: GuideOptions | false;
  guideWaitMs?: number;
  /** Set to true when the guide was still running at the cut-off, so the ranking went out without it. */
  report?: { guideMissed?: boolean };
}

export async function rankEventStreams(
  event: SportsEvent,
  legacy: StoredChannel[],
  scope: SearchScope,
  limit: number,
  listingsOverride?: EventListing[],
  options: RankOptions = {}
): Promise<RankedChannel[]> {
  try {
    const tables = await loadBroadcasterTables();
    const kickoff = new Date(event.startTime).getTime();
    const ev = {
      start: kickoff, home: event.homeTeam.name, away: event.awayTeam.name, leagueId: event.league?.id,
      homeShort: event.homeTeam.shortName, awayShort: event.awayTeam.shortName,
    };
    // The guide starts at once and runs beside the rest of the search.
    const categoryNamesP = loadCategoryNames(scope);
    const stationsP = stationCountries(scope.sourceIds);
    const guideP = options.guide === false
      ? Promise.resolve({ hits: new Map<string, string>(), channels: [] as StoredChannel[] })
      : categoryNamesP.then((names) => liveGuideHits(event, scope, names, options.guide || {}));
    const listings = listingsOverride ?? withEspnUsListing(await getEventListings(ev, searchListingCountries(event, tables)), event, tables);

    // Every broadcaster that may carry the match.
    const familyIds = new Set<string>();
    for (const l of listings) for (const n of l.broadcasters) for (const b of broadcastersForListingName(n, l.country, tables)) familyIds.add(b.id);
    for (const row of Object.values(tables.competitions[event.league?.id || ''] || {})) for (const id of row) familyIds.add(id);
    const categoryNames = await categoryNamesP;
    const listedBases = new Set(listings.flatMap((l) => l.broadcasters.flatMap((n) => channelNameForms(normaliseListingName(n)))));

    const shiftH = await maxShiftHours();
    const from = kickoff - 30 * 60 * 1000;
    const to = kickoff + 2 * HOUR;
    const titlePatterns = [...teamAliases(event.homeTeam.name), ...teamAliases(event.awayTeam.name)]
      .filter((a) => a.length >= 4)
      .flatMap(likePatternsFor)
      .slice(0, 40);

    const [namedChannels, familyChannels, titleRows] = await Promise.all([
      event.league?.sport === 'soccer' ? teamNamedChannels(ev, scope, categoryNames).catch(() => [] as StoredChannel[]) : [],
      broadcasterChannels(familyIds, tables, scope, categoryNames, listedBases).catch(() => [] as StoredChannel[]),
      windowPrograms(from, to, shiftH, { titlePatterns, scope }).catch(() => [] as ProgramRow[]),
    ]);

    const byId = new Map<string, Candidate>();
    for (const ch of legacy) byId.set(ch.stream_id, { channel: ch, programs: [], legacyHit: true });
    for (const ch of [...namedChannels, ...familyChannels]) if (!byId.has(ch.stream_id)) byId.set(ch.stream_id, { channel: ch, programs: [] });
    const titleIds = [...new Set(titleRows.map((r) => r.stream_id))].filter((id) => !byId.has(id)).slice(0, MAX_CANDIDATES);
    if (titleIds.length > 0) {
      const rows = await db.query<StoredChannel>(
        `SELECT * FROM channels WHERE stream_id IN (${inList(titleIds.length)})`,
        titleIds
      ).catch(() => [] as StoredChannel[]);
      for (const ch of rows) byId.set(ch.stream_id, { channel: ch, programs: [] });
    }

    const ids = [...byId.keys()].slice(0, MAX_CANDIDATES * 2);
    const progRows = await windowPrograms(from, to, shiftH, { streamIds: ids, scope }).catch(() => [] as ProgramRow[]);
    for (const r of progRows) {
      const wp = toWindowProgram(r);
      if (wp) byId.get(r.stream_id)?.programs.push(wp);
    }

    // The guide gets a short grace period; when it is slower the results go out without it.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const guide = await Promise.race([
      guideP,
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), options.guideWaitMs ?? GUIDE_WAIT_MS); }),
    ]).finally(() => clearTimeout(timer));
    if (guide === null && options.report) options.report.guideMissed = true;
    if (guide && guide.hits.size > 0) {
      const added = guide.channels.filter((ch) => !byId.has(ch.stream_id));
      for (const ch of added) byId.set(ch.stream_id, { channel: ch, programs: [] });
      const extra = await windowPrograms(from, to, shiftH, { streamIds: added.map((c) => c.stream_id), scope }).catch(() => [] as ProgramRow[]);
      for (const r of extra) {
        const wp = toWindowProgram(r);
        if (wp) byId.get(r.stream_id)?.programs.push(wp);
      }
      for (const [id, title] of guide.hits) {
        const cand = byId.get(id);
        if (cand) cand.guideTitle = title;
      }
    }

    for (const cand of byId.values()) {
      const first = parseCategoryIds(cand.channel.category_ids as any)[0];
      cand.categoryName = first ? categoryNames.get(first) : undefined;
    }

    return withLanguageReserve(rankCandidates([...byId.values()], ev, listings, tables, await stationsP), limit);
  } catch (err) {
    console.error('[eventStreamSearch] ranking failed, using plain results:', err);
    return legacy.slice(0, limit);
  }
}

/** Likely language and country of plain channels (no ranking), read from name, category and EPG id. */
export async function channelLanguages(channels: StoredChannel[]): Promise<Map<string, { language?: string; region?: string }>> {
  const sourceIds = [...new Set(channels.map((c) => c.source_id).filter(Boolean))] as string[];
  const [names, stations] = sourceIds.length > 0
    ? await Promise.all([loadCategoryNames({ sourceIds, categoryIds: [] }), stationCountries(sourceIds)])
    : [new Map<string, string>(), undefined];
  const out = new Map<string, { language?: string; region?: string }>();
  for (const ch of channels) {
    const first = parseCategoryIds(ch.category_ids as any)[0];
    const categoryName = first ? names.get(first) : undefined;
    const { language, region } = channelTag(parseChannelLabel(ch.name, categoryName, ch.epg_channel_id), categoryName, stations);
    out.set(ch.stream_id, { language, region });
  }
  return out;
}

// Station -> country index of the whole loaded list, rebuilt after any source's sync, an app
// channel write, a channel count change or a category rename. Large lineups can take a second,
// so it is built once and yields to the UI while it runs.
let stationsCache: { key: string; index: Promise<StationCountries> } | null = null;
// Every channel write made in the app bumps this, so a sync whose metadata write failed still rebuilds.
let channelWrites = 0;
dbEvents.subscribe('channels', () => { channelWrites++; });
export async function stationCountries(sourceIds: string[]): Promise<StationCountries> {
  const ids = [...new Set(sourceIds)].sort();
  if (ids.length === 0) return new Map();
  try {
    const names = await loadCategoryNames({ sourceIds: ids, categoryIds: [] });
    const key = await channelStateKey(ids, names);
    if (stationsCache?.key !== key) stationsCache = { key, index: buildStationCountries(ids, names) };
    return await stationsCache.index;
  } catch {
    return new Map();
  }
}

/** Changes whenever the channels or category names of the given (sorted) sources may have changed. */
async function channelStateKey(ids: string[], names: Map<string, string>): Promise<string> {
  const writes = channelWrites;
  const [[count], synced] = await Promise.all([
    db.query<{ n: number }>(`SELECT COUNT(*) AS n FROM channels WHERE source_id IN (${inList(ids.length)})`, ids),
    db.query<{ s: string; t: string | null }>(
      `SELECT source_id AS s, last_synced AS t FROM sourcesMeta WHERE source_id IN (${inList(ids.length)}) ORDER BY source_id`, ids
    ).catch(() => [] as { s: string; t: string | null }[]),
  ]);
  const perSource = synced.map((r) => `${r.s}=${r.t ?? ''}`).join(',');
  return `${ids.join(',')}#${count?.n ?? 0}#${perSource}#${writes}#${hashCategories(names)}`;
}

function hashCategories(names: Map<string, string>): string {
  let h = 0;
  for (const [id, name] of names) {
    const s = `${id}\u0000${name}\u0001`;
    for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  }
  return `${names.size}:${h >>> 0}`;
}

async function buildStationCountries(ids: string[], names: Map<string, string>): Promise<StationCountries> {
  try {
    const rows = await db.query<{ name: string; category_ids: string; epg_channel_id: string | null }>(
      `SELECT name, category_ids, epg_channel_id FROM channels WHERE source_id IN (${inList(ids.length)})`, ids
    );
    const index: StationCountries = new Map();
    for (let i = 0; i < rows.length; i++) {
      if (i % 5000 === 4999) await new Promise((r) => setTimeout(r, 0));
      const first = parseCategoryIds(rows[i].category_ids as any)[0];
      addStationCountry(index, parseChannelLabel(rows[i].name, first ? names.get(first) : undefined, rows[i].epg_channel_id));
    }
    return index;
  } catch {
    stationsCache = null; // a failed read is retried next time
    return new Map();
  }
}

async function loadCategoryNames(scope: SearchScope): Promise<Map<string, string>> {
  try {
    const rows = await db.query<{ category_id: string | number; category_name: string }>(
      `SELECT category_id, category_name FROM categories WHERE source_id IN (${inList(scope.sourceIds.length)})`,
      scope.sourceIds
    );
    return new Map(rows.map((r) => [String(r.category_id), r.category_name || '']));
  } catch {
    return new Map();
  }
}
