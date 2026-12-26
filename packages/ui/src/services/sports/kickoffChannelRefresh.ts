import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import type { Source, SportsEvent } from '@ynotv/core';
import { db, updateChannelNames } from '../../db';
import { dbEvents } from '../../db/sqlite-adapter';
import { resolveSourceUserAgent } from '../../db/sync';
import { useSportsSettingsStore } from '../../stores/sportsSettingsStore';
import { useUIStore } from '../../stores/uiStore';
import { getCachedSettings } from '../settings-cache';
import { ESPN_API_BASE } from './config';
import { clearCachedGameStreams } from './gameStreamSearcher';

const HOUR = 60 * 60_000;
const ATTEMPT_INTERVAL_MS = 2 * HOUR;
const REQUEST_TIMEOUT_MS = 60_000;
const ATTEMPTS_KEY = 'ynotv_kickoff_refresh_attempts';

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

/** One request, never repeated. A partial reply (206) counts as a failure, as in the native sync. */
async function getJson(url: string, userAgent: string): Promise<any> {
  const options = { method: 'GET', headers: { 'User-Agent': userAgent }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) };
  const isTauri = '__TAURI_INTERNALS__' in window || '__TAURI__' in window;
  const res = isTauri ? await tauriFetch(url, options) : await globalThis.fetch(url, options);
  if (!res.ok || res.status === 206) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Logged without the query of a URL, which holds the login. */
const warn = (what: string, err: unknown) => console.warn(`[KickoffRefresh] ${what} failed: ${String(err).replace(/\?\S*/g, '')}`);

/** Ids and names as `sync_xtream_source` stores them: of rows with the same id the first one with a name. */
async function fetchNames(source: Source): Promise<{ stream_id: string; name: string }[]> {
  const { url, username, password, user_agent } = await resolveSourceUserAgent(source);
  const reply = await getJson(`${url.replace(/\/+$/, '')}/player_api.php?username=${encodeURIComponent(username)}` +
    `&password=${encodeURIComponent(password)}&action=get_live_streams`, user_agent?.trim() ? user_agent : 'VLC/3.0.18 LibVLC/3.0.18');
  if (!Array.isArray(reply)) throw new Error('the reply is not a list');
  const seen = new Set<string>();
  return reply.flatMap((row) => {
    const id = typeof row?.stream_id === 'string' || Number.isFinite(row?.stream_id) ? String(row.stream_id) : '';
    if (!id.trim() || typeof row.name !== 'string' || !row.name.trim() || seen.has(id.trim())) return [];
    seen.add(id.trim());
    return [{ stream_id: `${source.id}_${id}`, name: row.name }];
  });
}

type ScheduleEvent = { uid?: string; date: string; status?: { type?: { name?: string } } };
let schedule: { readAt: number; events: Promise<ScheduleEvent[]> } | null = null;
const fetchSchedule = async (): Promise<ScheduleEvent[]> =>
  (await getJson(`${ESPN_API_BASE}/soccer/all/scoreboard`, 'Mozilla/5.0')).events ?? [];

/** Whether a match in the chosen football leagues is about to start: cached events first, then one request an hour at most. */
async function chosenMatchSoon(cached: SportsEvent[]): Promise<boolean> {
  const leagues = useSportsSettingsStore.getState().enabledLeagues.filter((id) => id in ESPN_LEAGUE_NUMBERS);
  if (leagues.length === 0) return false;
  if (cached.some((e) => e.status === 'scheduled' && leagues.includes(e.league.id) && kicksOffSoon(new Date(e.startTime).getTime()))) return true;
  if (!within(schedule?.readAt, HOUR)) {
    schedule = { readAt: Date.now(), events: fetchSchedule().catch((err) => { warn('schedule', err); return []; }) };
  }
  const numbers = new Set(leagues.map((id) => `l:${ESPN_LEAGUE_NUMBERS[id]}`));
  return (await schedule!.events).some((e) => e.status?.type?.name === 'STATUS_SCHEDULED' &&
    e.uid?.split('~').some((part) => numbers.has(part)) && kicksOffSoon(Date.parse(e.date)));
}

function readAttempts(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(ATTEMPTS_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

/** Checks and stores in one go, before the request. False when it cannot be stored: a restart would ask again. */
function reserveAttempt(sourceId: string): boolean {
  const attempts = readAttempts();
  if (within(attempts[sourceId], ATTEMPT_INTERVAL_MS)) return false;
  try {
    localStorage.setItem(ATTEMPTS_KEY, JSON.stringify({ ...attempts, [sourceId]: Date.now() }));
    return true;
  } catch {
    return false;
  }
}

/** The sync mark, or null while a sync runs; the UI flag also covers the gaps between a sync's sources. */
const idleMark = () => (useUIStore.getState().channelSyncing ? null : dbEvents.syncMark);

async function refreshNames(source: Source, refreshHours: number): Promise<void> {
  const mark = idleMark();
  if (mark === null || !reserveAttempt(source.id)) return;
  const channels = await fetchNames(source);
  if (channels.length === 0) return;

  const current = (await window.storage.getSources()).data?.find((s) => s.id === source.id);
  if (!current || !mayRefresh(current, refreshHours) || current.url !== source.url ||
    current.username !== source.username || current.password !== source.password) return;
  // A sync that started meanwhile has newer data
  if (idleMark() !== mark) return;
  const renamed = await updateChannelNames(source.id, channels);
  if (renamed > 0) clearCachedGameStreams();
  console.log(`[KickoffRefresh] ${source.name}: ${renamed} channels renamed`);
}

/** Read the channel names again when a match is about to start. Writes nothing but names; never throws. */
export async function refreshNamesBeforeKickoff(cachedEvents: SportsEvent[]): Promise<void> {
  try {
    if (!window.storage || idleMark() === null) return;
    const refreshHours = (await getCachedSettings()).data?.epgRefreshHours ?? 6;
    const synced = new Map((await db.sourcesMeta.toArray()).map((m) => [m.source_id, m.last_synced]));
    const attempts = readAttempts();
    const due = ((await window.storage.getSources()).data ?? []).filter((s) => {
      const last = synced.get(s.id);
      return mayRefresh(s, refreshHours) && !within(attempts[s.id], ATTEMPT_INTERVAL_MS) &&
        !within(last ? new Date(last).getTime() : undefined, HOUR);
    });
    if (due.length === 0 || !(await chosenMatchSoon(cachedEvents))) return;
    for (const source of due) {
      await refreshNames(source, refreshHours).catch((err) => warn(source.name, err));
    }
  } catch (err) {
    console.error('[KickoffRefresh] Failed:', err);
  }
}
