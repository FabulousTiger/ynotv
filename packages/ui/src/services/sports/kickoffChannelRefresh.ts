import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import type { Source } from '@ynotv/core';
import { db, updateChannelNames } from '../../db';
import { dbEvents, holdSyncsDuring } from '../../db/sqlite-adapter';
import { resolveSourceUserAgent } from '../../db/sync';
import { useSportsSettingsStore } from '../../stores/sportsSettingsStore';
import { useUIStore } from '../../stores/uiStore';
import { enqueueWrite } from '../tauri-bridge';
import { ESPN_API_BASE } from './config';
import { clearCachedGameStreams } from './gameStreamSearcher';
import type { MappedSportsEvent } from './types';

const HOUR = 60 * 60_000;
const ATTEMPT_INTERVAL_MS = 2 * HOUR;
const REQUEST_TIMEOUT_MS = 60_000;
const ATTEMPTS_KEY = 'ynotv_kickoff_refresh_attempts';
const SCHEDULE_KEY = 'ynotv_kickoff_refresh_schedule';

/** League ids in ESPN's all-football schedule, where an event only carries the number (checked 2026-12-26). */
export const ESPN_LEAGUE_NUMBERS: Record<string, string> = {
  'soccer-fifa.world': '606', 'soccer-fifa.wwc': '795', 'soccer-fifa.cwc': '5501',
  'soccer-uefa.champions': '775', 'soccer-uefa.europa': '776', 'soccer-uefa.europa.conf': '20296',
  'soccer-uefa.nations': '2395', 'soccer-uefa.super_cup': '5462', 'soccer-concacaf.leagues.cup': '19425',
  'soccer-eng.1': '700', 'soccer-eng.2': '3914', 'soccer-eng.fa': '3918', 'soccer-eng.league_cup': '3920', 'soccer-eng.charity': '5329',
  'soccer-esp.1': '740', 'soccer-esp.copa_del_rey': '3951', 'soccer-esp.super_cup': '8102',
  'soccer-ger.1': '720', 'soccer-ger.dfb_pokal': '3954', 'soccer-ger.super_cup': '8101',
  'soccer-ita.1': '730', 'soccer-ita.coppa_italia': '3956', 'soccer-ita.super_cup': '8103',
  'soccer-fra.1': '710', 'soccer-fra.coupe_de_france': '3952', 'soccer-fra.super_cup': '8357',
  'soccer-ned.1': '725', 'soccer-ned.cup': '3957', 'soccer-ned.supercup': '10749',
  'soccer-por.1': '715', 'soccer-por.taca.portugal': '20922', 'soccer-mex.1': '760',
  'soccer-usa.1': '770', 'soccer-usa.open': '5337', 'soccer-usa.nwsl': '8301', 'soccer-usa.nwsl.cup': '19868',
};

const within = (time: number | undefined, span: number) => time !== undefined && Math.abs(Date.now() - time) < span;
const kicksOffSoon = (kickoff: number) => kickoff > Date.now() && kickoff - Date.now() <= HOUR;

/** Xtream only: its stream ids are stable. Either interval at 0 means the user refreshes by hand. */
const mayRefresh = (s: Source, refreshHours: number) =>
  s.type === 'xtream' && s.enabled && !s.vod_only && !!s.username && !!s.password &&
  refreshHours > 0 && (s.custom_refresh_interval ?? refreshHours) > 0;

/** The only texts that reach the log: other errors can hold an address, a login or a source name. */
class Failure extends Error {
  constructor(readonly category: 'no answer' | 'refused' | 'invalid reply') { super(category); }
}
const warn = (what: 'channel names' | 'schedule' | 'check', err: unknown) =>
  console.warn(`[KickoffRefresh] ${what} failed: ${err instanceof Failure ? err.category : 'unexpected error'}`);

/** One request, never repeated. A partial reply (206) counts as a failure, as in the native sync. */
async function getJson(url: string, userAgent: string, validateRaw?: (text: string) => void): Promise<any> {
  const options = { method: 'GET', headers: { 'User-Agent': userAgent }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) };
  const isTauri = '__TAURI_INTERNALS__' in window || '__TAURI__' in window;
  const noAnswer = () => { throw new Failure('no answer'); };
  const res = await (isTauri ? tauriFetch : globalThis.fetch)(url, options).catch(noAnswer);
  if (!res.ok || res.status === 206) throw new Failure('refused');
  const body = await res.arrayBuffer().catch(noAnswer);
  try {
    // Fails on broken UTF-8, as the native sync does; res.json() would put in replacement characters
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body);
    const parsed = JSON.parse(text);
    validateRaw?.(text);
    return parsed;
  } catch {
    throw new Failure('invalid reply');
  }
}

const isText = (v: unknown) => v == null || (typeof v === 'string' && !/\p{Surrogate}/u.test(v));
const TEXT_FIELDS = ['name', 'stream_type', 'stream_icon', 'epg_channel_id', 'category_id', 'direct_source', 'added', 'custom_sid'];

// JSON.parse has checked syntax but lost duplicate keys and the spelling of numbers.
// Consume whole strings so quoted punctuation and nested metadata cannot impersonate row fields.
function validateRawRows(text: string) {
  const fields = new Set<string>();
  let depth = 0;
  const tokens = /[\[\]{}]|("(?:[^"\\]|\\.)*")(?:\s*:\s*(-?[\d.eE+-]+)?)?/g;
  for (const [token, quoted, number] of text.matchAll(tokens)) {
    if (!quoted) {
      if (token === '{' && depth === 1) fields.clear();
      depth += token === '{' || token === '[' ? 1 : -1;
    } else if (depth === 2 && token.length > quoted.length) {
      const key = JSON.parse(quoted);
      if (fields.has(key)) throw new Failure('invalid reply');
      fields.add(key);
      if ((key === 'stream_id' || key === 'tv_archive') && number && (number === '-0' || /[.eE]/.test(number))) {
        throw new Failure('invalid reply');
      }
    }
  }
}

/** Whether the native sync's `XtreamStream` accepts the row; it rejects the whole reply for one it does not. */
const isValidRow = (row: any) =>
  row !== null && typeof row === 'object' && !Array.isArray(row) && TEXT_FIELDS.every((field) => isText(row[field])) &&
  (row.tv_archive == null || (row.tv_archive | 0) === row.tv_archive) &&
  // Not a native rule: JSON.parse has rounded such an id, so it can be another channel's
  (typeof row.stream_id !== 'number' || Number.isSafeInteger(row.stream_id));

/** Ids and names as `sync_xtream_source` stores them: of rows with the same id the first one with a name. */
async function fetchNames(source: Source): Promise<{ stream_id: string; name: string }[]> {
  const { url, username, password, user_agent } = await resolveSourceUserAgent(source);
  const reply = await getJson(`${url.replace(/\/+$/, '')}/player_api.php?username=${encodeURIComponent(username)}` +
    `&password=${encodeURIComponent(password)}&action=get_live_streams`, user_agent?.trim() ? user_agent : 'VLC/3.0.18 LibVLC/3.0.18', validateRawRows);
  if (!Array.isArray(reply) || !reply.every(isValidRow)) throw new Failure('invalid reply');
  const seen = new Set<string>();
  return reply.flatMap((row) => {
    const id = typeof row.stream_id === 'string' || typeof row.stream_id === 'number' ? String(row.stream_id) : '';
    if (!id.trim() || !row.name?.trim() || seen.has(id.trim())) return [];
    seen.add(id.trim());
    return [{ stream_id: `${source.id}_${id}`, name: row.name }];
  });
}

type ScheduleEvent = { uid?: string; date: string; status?: string };
let scheduleRequest: Promise<ScheduleEvent[]> | null = null;

async function fetchSchedule(): Promise<ScheduleEvent[]> {
  const events = (await getJson(`${ESPN_API_BASE}/soccer/all/scoreboard`, 'Mozilla/5.0'))?.events;
  if (!Array.isArray(events)) throw new Failure('invalid reply');
  return events.map((e) => ({ uid: e?.uid, date: e?.date, status: e?.status?.type?.name }));
}

/** Stored before the request, so that a failure or a restart does not ask again within the hour. */
async function readSchedule(): Promise<ScheduleEvent[]> {
  if (scheduleRequest) return scheduleRequest;
  const stored = readStored(SCHEDULE_KEY);
  if (within(stored.readAt, HOUR)) return stored.events ?? [];
  const readAt = Date.now();
  if (!store(SCHEDULE_KEY, { readAt })) return [];
  scheduleRequest = fetchSchedule().catch((err) => { warn('schedule', err); return []; });
  const events = await scheduleRequest;
  scheduleRequest = null;
  store(SCHEDULE_KEY, { readAt, events });
  return events;
}

/** Whether a match in the chosen football leagues is about to start: cached events first, then one request an hour at most. */
async function chosenMatchSoon(cached: MappedSportsEvent[]): Promise<boolean> {
  const leagues = useSportsSettingsStore.getState().enabledLeagues.filter((id) => id in ESPN_LEAGUE_NUMBERS);
  if (leagues.length === 0) return false;
  if (cached.some((e) => e.espnStatus === 'STATUS_SCHEDULED' && leagues.includes(e.league.id) && kicksOffSoon(new Date(e.startTime).getTime()))) return true;
  const numbers = new Set(leagues.map((id) => `l:${ESPN_LEAGUE_NUMBERS[id]}`));
  const excluded = new Set(cached.filter(e => e.espnStatus && e.espnStatus !== 'STATUS_SCHEDULED').map(e => `e:${e.id}`));
  return (await readSchedule()).some((e) => e.status === 'STATUS_SCHEDULED' &&
    !e.uid?.split('~').some(part => excluded.has(part)) &&
    e.uid?.split('~').some((part) => numbers.has(part)) && kicksOffSoon(Date.parse(e.date)));
}

function readStored(key: string): Record<string, any> {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

function store(key: string, value: object): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** Checks and stores in one go, before the request. False when it cannot be stored: a restart would ask again. */
function reserveAttempt(sourceId: string): boolean {
  const attempts = readStored(ATTEMPTS_KEY);
  return !within(attempts[sourceId], ATTEMPT_INTERVAL_MS) && store(ATTEMPTS_KEY, { ...attempts, [sourceId]: Date.now() });
}

/** The sync mark, or null while a sync runs; the UI flag also covers the gaps between a sync's sources. */
const idleMark = () => (useUIStore.getState().channelSyncing ? null : dbEvents.syncMark);

const readRefreshHours = async (): Promise<number> => (await window.storage.getSettings()).data?.epgRefreshHours ?? 6;

async function refreshNames(source: Source, mark: number): Promise<void> {
  // A sync since the source was found due has newer data
  if (idleMark() !== mark || !reserveAttempt(source.id)) return;
  const channels = await fetchNames(source);
  if (channels.length === 0) return;

  // In the queue of the source and settings writes: an edit is seen here or waits for the names
  const renamed = await enqueueWrite(async () => {
    const [sources, refreshHours] = await Promise.all([window.storage.getSources(), readRefreshHours()]);
    const current = sources.data?.find((s) => s.id === source.id);
    if (!current || !mayRefresh(current, refreshHours) || current.url !== source.url ||
      current.username !== source.username || current.password !== source.password || idleMark() !== mark) return 0;
    return holdSyncsDuring(() => updateChannelNames(source.id, channels));
  });
  if (renamed > 0) clearCachedGameStreams();
  console.log(`[KickoffRefresh] ${renamed} channels renamed`);
}

/** Read the channel names again when a match is about to start. Writes nothing but names; never throws. */
export async function refreshNamesBeforeKickoff(cachedEvents: MappedSportsEvent[]): Promise<void> {
  try {
    const mark = idleMark();
    if (!window.storage || mark === null) return;
    const refreshHours = await readRefreshHours();
    const synced = new Map((await db.sourcesMeta.toArray()).map((m) => [m.source_id, m.last_synced]));
    const attempts = readStored(ATTEMPTS_KEY);
    const due = ((await window.storage.getSources()).data ?? []).filter((s) => {
      const last = synced.get(s.id);
      return mayRefresh(s, refreshHours) && !within(attempts[s.id], ATTEMPT_INTERVAL_MS) &&
        !within(last ? new Date(last).getTime() : undefined, HOUR);
    });
    if (due.length === 0 || !(await chosenMatchSoon(cachedEvents))) return;
    for (const source of due) {
      await refreshNames(source, mark).catch((err) => warn('channel names', err));
    }
  } catch (err) {
    warn('check', err);
  }
}
