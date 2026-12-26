// Runs the refresh against a real SQLite (node:sqlite) with the app's own schema,
// and compares every column of every table before and after.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';

const h = vi.hoisted(() => ({
  sqlite: null as any, leagues: [] as string[], hours: 6, fetch: null as unknown as (url: string) => Promise<unknown>,
}));

vi.mock('@tauri-apps/plugin-sql', async () => {
  const { DatabaseSync: Sqlite } = await import('node:sqlite');
  // node:sqlite binds `$n` by name, the app's plugin by position
  const bind = (sql: string, params: any[] = []) =>
    /\$1\b/.test(sql) ? [Object.fromEntries(params.map((p, i) => [`$${i + 1}`, p]))] : params;
  return { default: { load: async () => {
    const sqlite = h.sqlite = new Sqlite(':memory:', { enableForeignKeyConstraints: false });
    return {
      execute: async (sql: string, params?: any[]) =>
        ({ rowsAffected: Number(sqlite.prepare(sql).run(...bind(sql, params) as any[]).changes) }),
      select: async (sql: string, params?: any[]) => sqlite.prepare(sql).all(...bind(sql, params) as any[]),
    };
  } } };
});
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: (url: string) => h.fetch(url) }));
vi.mock('../../settings-cache', () => ({ getCachedSettings: async () => ({ data: { epgRefreshHours: h.hours } }) }));
vi.mock('../../../stores/sportsSettingsStore', () => ({
  useSportsSettingsStore: { getState: () => ({ enabledLeagues: h.leagues }) },
}));

import { SPORT_CONFIG } from '../config';

let NOW = Date.parse('2026-12-26T14:20:00Z');
const MIN = 60_000;
const source = (id = 'a', over = {}) =>
  ({ id, name: id, type: 'xtream', url: `http://${id}`, username: 'u', password: 'p', enabled: true, ...over }) as any;
const match = (minutes: number, over = {}) =>
  ({ status: 'scheduled', league: { id: 'soccer-eng.2' }, startTime: new Date(NOW + minutes * MIN), ...over }) as any;
const espn = (minutes: number, name = 'STATUS_SCHEDULED', league = '3914') =>
  ({ uid: `s:600~l:${league}~e:1`, date: new Date(NOW + minutes * MIN).toISOString(), status: { type: { name } } });
const RENAMED = [{ stream_id: 1, name: 'EVENT 1: Alpha v Beta' }];

let mod: typeof import('../kickoffChannelRefresh');
let adapter: typeof import('../../../db/sqlite-adapter');
let ui: typeof import('../../../stores/uiStore').useUIStore;
let sources: any[];
let reply: () => unknown;
let scheduleReply: () => any;
let status: number;
let requests: string[];
const toProvider = () => requests.filter((u) => u.includes('player_api'));
const toSchedule = () => requests.filter((u) => u.includes('espn'));

async function load() {
  const { db } = await import('../../../db');
  await db.query('SELECT 1'); // waits for the schema
  await new Promise((done) => setTimeout(done, 5)); // and for the category backfill after it
  adapter = await import('../../../db/sqlite-adapter');
  ui = (await import('../../../stores/uiStore')).useUIStore;
  mod = await import('../kickoffChannelRefresh');
}

function seed() {
  const tables = h.sqlite.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`).all();
  for (const { name } of tables) h.sqlite.exec(`DELETE FROM "${name}"`);
  fill('channels', { stream_id: 'a_1', source_id: 'a', name: 'EVENT 1', category_ids: '["a_10"]' });
  fill('channels', { stream_id: 'a_2', source_id: 'a', name: 'EVENT 2' });
  fill('channels', { stream_id: 'a_4', source_id: 'b', name: 'OTHER SOURCE' });
  fill('channels', { stream_id: 'a_5', source_id: 'a', name: 'NAMELESS IN THE REPLY' });
  fill('channels', { stream_id: 'a_6', source_id: 'a', name: 'SAME NAME' });
  fill('channel_categories', { stream_id: 'a_1', source_id: 'a', category_id: 'a_10' });
  fill('categories', { category_id: 'a_10', source_id: 'a' });
  fill('custom_group_channels', { stream_id: 'a_1' });
  fill('epg_channel_overrides', { stream_id: 'a_1' });
  fill('dvr_schedules', { channel_id: 'a_1', source_id: 'a', channel_name: 'EVENT 1' });
  fill('dvr_recordings', { channel_name: 'EVENT 1' });
  fill('channelMetadata', { stream_id: 'a_1', source_id: 'a' });
  fill('sourcesMeta', { source_id: 'a', last_synced: new Date(NOW - 180 * MIN).toISOString() });
}

/** Inserts a row with a value in every column. */
function fill(table: string, over: Record<string, unknown>) {
  const cols = (h.sqlite as DatabaseSync).prepare(`PRAGMA table_info(${table})`).all() as { name: string; type: string }[];
  const values = cols.map((c, i) => over[c.name] ?? (/INT|BOOL|REAL/.test(c.type) ? i + 1 : `${c.name} value`));
  h.sqlite.prepare(`INSERT INTO ${table} (${cols.map((c) => `"${c.name}"`)}) VALUES (${cols.map(() => '?')})`).run(...values);
}

function snapshot(): Record<string, any[]> {
  const tables = h.sqlite.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[];
  return Object.fromEntries(tables.map(({ name }) => [name, h.sqlite.prepare(`SELECT * FROM "${name}"`).all().map((r: any) => ({ ...r }))]));
}
const nameOf = (id: string) => h.sqlite.prepare('SELECT name FROM channels WHERE stream_id = ?').get(id).name;
const run = (events: any[] = [match(40)]) => mod.refreshNamesBeforeKickoff(events);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW += 24 * 60 * MIN); // a new day, so no schedule is left from the test before
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  localStorage.clear();
  h.leagues = ['nfl', 'soccer-eng.2'];
  h.hours = 6;
  sources = [source()];
  reply = () => RENAMED;
  scheduleReply = () => ({ events: [] });
  requests = [];
  (window as any).storage = { getSources: async () => ({ data: structuredClone(sources) }) };
  status = 200;
  h.fetch = async (url) => {
    requests.push(url);
    return { ok: status < 300, status, json: async () => (url.includes('espn') ? scheduleReply() : reply()) };
  };
  await load();
  seed();
});
afterEach(() => {
  while (adapter.dbEvents.syncMark === null) adapter.dbEvents.closeSyncGate();
  ui.setState({ channelSyncing: false });
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (window as any).storage;
});

describe('what it writes', () => {
  it('changes one name and no other column of any table', async () => {
    reply = () => [
      { stream_id: 1, name: '' },
      { stream_id: 1, name: 'EVENT 1: Alpha v Beta', num: 99, category_id: '77', epg_channel_id: 'x', stream_icon: 'x', tv_archive: 0 },
      { stream_id: '1', name: 'SECOND COPY' },
      { stream_id: 3, name: 'NEW', category_id: '77' },
      { stream_id: 4, name: 'NOT YOURS' },
      { stream_id: 5, name: null },
      { stream_id: 6, name: 'SAME NAME', num: 99 },
    ];
    const before = snapshot();
    expect(Object.values(before.channels[0]).every((v) => v !== null)).toBe(true);

    await run();

    const after = snapshot();
    expect(after.channels[0].name).toBe('EVENT 1: Alpha v Beta');
    before.channels[0].name = 'EVENT 1: Alpha v Beta';
    expect(after).toEqual(before);
    expect(toProvider()).toEqual(['http://a/player_api.php?username=u&password=p&action=get_live_streams']);
  });

  it('tells the channel lists and drops cached match searches, only when a name changed', async () => {
    const streams = await import('../gameStreamSearcher');
    const told = vi.fn();
    adapter.dbEvents.subscribe('channels', told);
    streams.setCachedGameStreams('m', []);
    reply = () => [{ stream_id: 1, name: 'EVENT 1' }];
    await run();
    expect([told.mock.calls.length, streams.getCachedGameStreams('m')]).toEqual([0, []]);
    vi.setSystemTime(NOW + 121 * MIN);
    streams.setCachedGameStreams('m', []);
    reply = () => RENAMED;
    await run([match(130)]);
    expect([told.mock.calls.length, streams.getCachedGameStreams('m')]).toEqual([1, null]);
  });

  it.each([
    ['an empty list', () => []],
    ['one bare row', () => RENAMED[0]],
    ['rows keyed by index', () => ({ 0: RENAMED[0] })],
    ['an error object', () => ({ error: 'maintenance' })],
    ['an HTML page', () => { throw new SyntaxError('Unexpected token <'); }],
    ['a partial reply', () => RENAMED, 206],
    ['an error status', () => RENAMED, 500],
  ] as [string, () => unknown, number?][])('writes nothing for %s', async (_name, bad, code = 200) => {
    [reply, status] = [bad, code];
    const before = snapshot();
    await run();
    expect(toProvider()).toHaveLength(1);
    expect(snapshot()).toEqual(before);
  });

  it.each([
    ['deleted', () => { sources = []; }],
    ['disabled', () => { sources[0].enabled = false; }],
    ['given another address', () => { sources[0].url = 'http://new'; }],
    ['given another user name', () => { sources[0].username = 'new'; }],
    ['given another password', () => { sources[0].password = 'new'; }],
  ])('writes nothing when the source was %s during the request', async (_name, edit) => {
    reply = () => { edit(); return RENAMED; };
    await run();
    expect(toProvider()).toHaveLength(1);
    expect(nameOf('a_1')).toBe('EVENT 1');
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('logs why it failed, without the login', async () => {
    reply = () => RENAMED[0];
    await run();
    reply = () => { throw new Error('no route to (http://a/player_api.php?username=u&password=p)'); };
    vi.setSystemTime(NOW + 120 * MIN);
    await run([match(130)]);
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      ['[KickoffRefresh] a failed: Error: the reply is not a list'],
      ['[KickoffRefresh] a failed: Error: no route to (http://a/player_api.php'],
    ]);
  });
});

describe('next to a sync', () => {
  it('does not start, nor use up the attempt, while one runs', async () => {
    await adapter.withSyncGate(async () => { await run(); await run([]); });
    ui.setState({ channelSyncing: true });
    await run();
    expect(requests).toEqual([]);
    expect(ui.getState().channelSyncing).toBe(true);
    ui.setState({ channelSyncing: false });
    await run();
    expect(nameOf('a_1')).toBe('EVENT 1: Alpha v Beta');
  });

  it.each([
    ['still runs', () => { adapter.dbEvents.openSyncGate(); }],
    ['is between two sources', () => { ui.setState({ channelSyncing: true }); }],
    ['already ended', () => { void adapter.withSyncGate(async () => {}); }],
  ])('leaves the names to a sync that started during the request and %s', async (_name, sync) => {
    reply = async () => { sync(); await Promise.resolve(); return RENAMED; };
    await run();
    expect(toProvider()).toHaveLength(1);
    expect(nameOf('a_1')).toBe('EVENT 1');
  });
});

describe('which sources', () => {
  it.each([
    ['the global interval is 0', () => { h.hours = 0; }],
    ['only the global interval is 0', () => { h.hours = 0; sources[0].custom_refresh_interval = 4; }],
    ['the interval of the source is 0', () => { sources[0].custom_refresh_interval = 0; }],
    ['it is a playlist', () => { sources[0].type = 'm3u'; }],
    ['it is a Stalker source', () => { sources[0].type = 'stalker'; }],
    ['it is off', () => { sources[0].enabled = false; }],
    ['it has films only', () => { sources[0].vod_only = true; }],
    ['it was synced within the hour', () => {
      h.sqlite.prepare('UPDATE sourcesMeta SET last_synced = ?').run(new Date(NOW - 59 * MIN).toISOString());
    }],
  ])('asks nobody when %s', async (_name, change) => {
    change();
    await run();
    await run([]);
    expect(requests).toEqual([]);
  });

  it('asks each source once per two hours, also after a failure and a restart', async () => {
    sources = [source('a'), source('b')];
    reply = () => { throw new Error('down'); };
    await run();
    expect(toProvider()).toHaveLength(2);
    vi.setSystemTime(NOW + 119 * MIN);
    await run([match(130)]);
    vi.resetModules();
    await load();
    seed();
    await run([match(130)]);
    expect(toProvider()).toHaveLength(2);
    vi.setSystemTime(NOW + 120 * MIN);
    await run([match(130)]);
    expect(toProvider()).toHaveLength(4);
  });

  it('asks once when two checks overlap', async () => {
    await Promise.all([run(), run()]);
    expect(toProvider()).toHaveLength(1);
  });

  it('asks nobody when the attempt cannot be stored', async () => {
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    await run();
    await run();
    expect(toProvider()).toEqual([]);
  });
});

describe('which matches', () => {
  it('knows the schedule number of every football league in the app', () => {
    expect(Object.keys(mod.ESPN_LEAGUE_NUMBERS).sort())
      .toEqual(Object.keys(SPORT_CONFIG).filter((id) => SPORT_CONFIG[id].sport === 'soccer').sort());
  });

  it('uses a cached match without reading the schedule', async () => {
    await run();
    expect(toSchedule()).toEqual([]);
    expect(toProvider()).toHaveLength(1);
  });

  it.each([
    ['cached, too early', () => match(61), null],
    ['cached, started', () => match(0), null],
    ['cached, postponed', () => match(30, { status: 'postponed' }), null],
    ['cached, another league', () => match(30, { league: { id: 'soccer-eng.1' } }), null],
    ['scheduled, too early', null, () => espn(61)],
    ['scheduled, started', null, () => espn(0)],
    ['scheduled, postponed', null, () => espn(30, 'STATUS_POSTPONED')],
    ['scheduled, cancelled', null, () => espn(30, 'STATUS_CANCELED')],
    ['scheduled, another league', null, () => espn(30, 'STATUS_SCHEDULED', '700')],
  ])('does not refresh for a match that is %s', async (_name, cached, event) => {
    scheduleReply = () => ({ events: event ? [event()] : [] });
    await run(cached ? [cached()] : []);
    expect(toSchedule()).toHaveLength(1);
    expect(toProvider()).toEqual([]);
  });

  it('finds a match in the schedule', async () => {
    scheduleReply = () => ({ events: [espn(60)] });
    await run([]);
    expect(toProvider()).toHaveLength(1);
  });

  it('reads the schedule once an hour, also when that failed or two checks overlap', async () => {
    scheduleReply = () => { throw new Error('down'); };
    await Promise.all([run([]), run([])]);
    vi.setSystemTime(NOW + 59 * MIN);
    await run([]);
    expect(toSchedule()).toHaveLength(1);
    vi.setSystemTime(NOW + 60 * MIN);
    await run([]);
    expect(toSchedule()).toHaveLength(2);
  });

  it('asks nobody without a chosen football league', async () => {
    h.leagues = ['nfl'];
    await run();
    expect(requests).toEqual([]);
  });
});
