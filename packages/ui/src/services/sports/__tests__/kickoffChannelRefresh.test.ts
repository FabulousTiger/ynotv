// Runs the refresh against a real SQLite (node:sqlite) with the app's own schema,
// and compares every column of every table before and after.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';

const h = vi.hoisted(() => ({
  sqlite: null as any, leagues: [] as string[], hours: 6, fetch: null as unknown as (url: string) => Promise<unknown>,
  checkPlan: null as null | ((sql: string) => void),
  stored: {} as any, onNameWrite: null as null | (() => void), done: [] as string[],
}));

vi.mock('@tauri-apps/plugin-sql', async () => {
  const { DatabaseSync: Sqlite } = await import('node:sqlite');
  // node:sqlite binds `$n` by name, the app's plugin by position
  const bind = (sql: string, params: any[] = []) =>
    /\$1\b/.test(sql) ? [Object.fromEntries(params.map((p, i) => [`$${i + 1}`, p]))] : params;
  return { default: { load: async () => {
    const sqlite = h.sqlite = new Sqlite(':memory:', { enableForeignKeyConstraints: false });
    return {
      execute: async (sql: string, params?: any[]) => {
        if (sql.includes('SET name = listed.name')) h.checkPlan?.(sql);
        if (h.onNameWrite && sql.includes('SET name = listed.name')) {
          h.onNameWrite();
          await new Promise((done) => setTimeout(done, 20));
          h.done.push('names written');
        }
        return { rowsAffected: Number(sqlite.prepare(sql).run(...bind(sql, params) as any[]).changes) };
      },
      select: async (sql: string, params?: any[]) => sqlite.prepare(sql).all(...bind(sql, params) as any[]),
    };
  } } };
});
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: (url: string) => h.fetch(url) }));
vi.mock('@tauri-apps/plugin-store', () => ({ Store: { load: async () => h.stored } }));
vi.mock('../../../stores/sportsSettingsStore', () => ({
  useSportsSettingsStore: { getState: () => ({ enabledLeagues: h.leagues }) },
}));

import { SPORT_CONFIG } from '../config';
import { mapESPNEvent } from '../mappers';

let NOW = Date.parse('2026-12-26T14:20:00Z');
const MIN = 60_000;
const source = (id = 'a', over = {}) =>
  ({ id, name: id, type: 'xtream', url: `http://${id}`, username: 'u', password: 'p', enabled: true, ...over }) as any;
const match = (minutes: number, over = {}) =>
  ({ ...cached(minutes, 'STATUS_SCHEDULED', 'pre'), ...over }) as any;
/** A match as the sports section caches it, from the reply of ESPN. */
const cached = (minutes: number, name: string, state: string) => mapESPNEvent({
  id: '1', name: 'Alpha v Beta', date: new Date(NOW + minutes * MIN).toISOString(), status: { type: { name, state } }, competitions: [],
} as any, 'soccer-eng.2');
const espn = (minutes: number, name = 'STATUS_SCHEDULED', league = '3914') =>
  ({ uid: `s:600~l:${league}~e:1`, date: new Date(NOW + minutes * MIN).toISOString(), status: { type: { name } } });
const RENAMED = [{ stream_id: 1, name: 'EVENT 1: Alpha v Beta' }];

let mod: typeof import('../kickoffChannelRefresh');
let adapter: typeof import('../../../db/sqlite-adapter');
let ui: typeof import('../../../stores/uiStore').useUIStore;
let bridge: typeof import('../../tauri-bridge').Bridge;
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
  bridge = (await import('../../tauri-bridge')).Bridge;
  (window as any).storage = bridge;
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
/** A string or bytes are sent as they are, anything else as JSON. */
const bytes = (body: any) =>
  body instanceof Uint8Array ? body : new TextEncoder().encode(typeof body === 'string' ? body : JSON.stringify(body));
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
  h.onNameWrite = null;
  h.done = [];
  Object.assign(h.stored, {
    get: async (key: string) => (key === 'sources' ? structuredClone(sources) : { epgRefreshHours: h.hours }),
    set: async (key: string, value: any) => {
      await new Promise((done) => setTimeout(done, 5));
      if (key === 'sources') sources = value;
      else h.hours = value.epgRefreshHours;
      h.done.push(`${key} saved`);
    },
    save: async () => {},
  });
  status = 200;
  h.fetch = async (url) => {
    requests.push(url);
    const body = async () => (url.includes('espn') ? scheduleReply() : reply());
    return { ok: status < 300, status, arrayBuffer: async () => bytes(await body()) };
  };
  await load();
  seed();
});
afterEach(() => {
  h.checkPlan = null;
  while (adapter.dbEvents.syncMark === null) adapter.dbEvents.closeSyncGate();
  ui.setState({ channelSyncing: false });
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (window as any).storage;
});

describe('what it writes', () => {
  it.each([1, 4])('looks up 60000 names by stream id with %i sources before and after ANALYZE', async (count) => {
    const { updateChannelNames } = await import('../../../db');
    const sqlite: DatabaseSync = h.sqlite;
    sqlite.exec('DELETE FROM channels; ANALYZE; DELETE FROM sqlite_stat1; ANALYZE sqlite_schema');
    sqlite.exec('BEGIN');
    const insert = sqlite.prepare("INSERT INTO channels(stream_id, source_id, name) VALUES (?, ?, 'old')");
    for (let s = 0; s < count; s++) {
      for (let i = 0; i < 60000; i++) insert.run(s + '_' + i, String(s));
    }
    sqlite.exec('COMMIT');
    h.checkPlan = (sql) => {
      const plan = sqlite.prepare('EXPLAIN QUERY PLAN ' + sql).all().map(row => row.detail).join('\n');
      expect(plan).toMatch(/SEARCH channels .* \(stream_id=\?\)/);
    };
    for (const name of ['first', 'second']) {
      const rows = Array.from({ length: 60000 }, (_, i) => ({ stream_id: '0_' + i, name }));
      expect(await updateChannelNames('0', rows)).toBe(rows.length);
      sqlite.exec('ANALYZE');
    }
  }, 15000);

  it('changes one name and no other column of any table', async () => {
    reply = () => [
      { stream_id: 1, name: '' },
      { stream_id: 1, name: 'EVENT 1: Alpha v Beta', num: 99, category_id: '77', epg_channel_id: 'x', stream_icon: 'x', tv_archive: 0 },
      { stream_id: '1', name: 'SECOND COPY' },
      { stream_id: 3, name: 'NEW', category_id: '77' },
      { stream_id: 4, name: 'NOT YOURS' },
      { stream_id: 5, name: null },
      { stream_id: 5 },
      { stream_id: null, name: 'NO ID' },
      { name: 'NO ID EITHER' },
      { stream_id: 6, name: 'SAME NAME', num: 99, stream_icon: null, tv_archive: null },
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
    ['an HTML page', () => '<html></html>'],
    ['a list that breaks off', () => '[{"stream_id":1,"name":"EVENT 1: Alpha v Beta"},'],
    ['a row that is null', () => [...RENAMED, null]],
    ['a row that is a text', () => [...RENAMED, 'x']],
    ['a row that is a list', () => [...RENAMED, []]],
    ['a name that is a number', () => [...RENAMED, { stream_id: 2, name: 7 }]],
    ['a name that is a number in a row without id', () => [...RENAMED, { name: 7 }]],
    ['a category that is a number', () => [...RENAMED, { stream_id: 2, name: 'x', category_id: 7 }]],
    ['an archive flag that is a text', () => [...RENAMED, { stream_id: 2, name: 'x', tv_archive: '1' }]],
    ['an archive flag that is a fraction', () => [...RENAMED, { stream_id: 2, name: 'x', tv_archive: 0.5 }]],
    ['a decimal id', () => '[{"stream_id":1.0,"name":"x"}]'],
    ['an exponent id', () => '[{"stream_id":1,"name":"x"},{"stream_id":2e0}]'],
    ['a decimal archive flag', () => '[{"stream_id":1,"name":"x","tv_archive":1.0}]'],
    ['a repeated id', () => '[{"stream_id":2,"stream_id":1,"name":"x"}]'],
    ['a repeated escaped field', () => '[{"stream_id":1,"name":null,"n\\u0061me":"x"}]'],
    ['a name with half a character', () => '[{"stream_id":1,"name":"x\\ud800"}]'],
    ['a name in another encoding', () => new Uint8Array([...bytes('[{"stream_id":1,"name":"'), 0xe9, ...bytes('"}]')])],
    ['an id JavaScript rounds', () => '[{"stream_id":1,"name":"x"},{"stream_id":9007199254740993,"name":"ANOTHER CHANNEL"}]'],
    ['a partial reply', () => RENAMED, 206],
    ['an error status', () => RENAMED, 500],
  ] as [string, () => unknown, number?][])('writes nothing for %s', async (_name, bad, code = 200) => {
    [reply, status] = [bad, code];
    const before = snapshot();
    await run();
    expect(toProvider()).toHaveLength(1);
    expect(snapshot()).toEqual(before);
  });

  it('distinguishes row keys from quoted text and nested metadata', async () => {
    reply = () => '[{"name":"} \\"stream_id\\":1.0","extra":[{"stream_id":2.0}],"stream_id":1}]';
    await run();
    expect(nameOf('a_1')).toBe('} "stream_id":1.0');
  });

  it('never writes to the channel a rounded id points at, but takes a long id sent as text', async () => {
    h.sqlite.prepare("UPDATE channels SET stream_id = 'a_9007199254740992' WHERE stream_id = 'a_2'").run();
    h.sqlite.prepare("UPDATE channels SET stream_id = 'a_9007199254740993' WHERE stream_id = 'a_6'").run();
    reply = () => '[{"stream_id":9007199254740993,"name":"NEW"}]';
    await run();
    expect([nameOf('a_9007199254740992'), nameOf('a_9007199254740993')]).toEqual(['EVENT 2', 'SAME NAME']);
    vi.setSystemTime(NOW + 120 * MIN);
    reply = () => '[{"stream_id":"9007199254740993","name":"NEW"}]';
    await run([match(130)]);
    expect([nameOf('a_9007199254740992'), nameOf('a_9007199254740993')]).toEqual(['EVENT 2', 'NEW']);
  });

  it.each([
    ['deleted', () => { sources = []; }],
    ['set to manual refresh', () => { sources[0].custom_refresh_interval = 0; }],
    ['set to manual refresh with all others', () => { h.hours = 0; }],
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

  it('logs only the kind of failure: no address, login, source name or error text', async () => {
    sources = [source('a', { name: 'My source' })];
    const failures: [() => unknown, number][] = [
      [() => RENAMED, 200],
      [() => RENAMED[0], 200],
      [() => RENAMED, 403],
      [() => { throw new Error('no route to (http://a/player_api.php?username=u&password=p)'); }, 200],
    ];
    for (const [i, [bad, code]] of failures.entries()) {
      [reply, status] = [bad, code];
      vi.setSystemTime(NOW + i * 120 * MIN);
      await run([match(i * 120 + 30)]);
    }
    vi.setSystemTime(NOW + 480 * MIN);
    [reply, status] = [() => RENAMED, 200];
    h.onNameWrite = () => { throw new Error('My source at http://a'); };
    await run([match(510)]);
    vi.setSystemTime(NOW + 600 * MIN);
    scheduleReply = () => { throw new Error('http://a'); };
    await run([]);
    h.stored.get = async () => { throw new Error('My source at http://a'); };
    await run();
    expect(vi.mocked(console.log).mock.calls.filter(([text]) => String(text).includes('KickoffRefresh')))
      .toEqual([['[KickoffRefresh] 1 channels renamed']]);
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      ['[KickoffRefresh] channel names failed: invalid reply'],
      ['[KickoffRefresh] channel names failed: refused'],
      ['[KickoffRefresh] channel names failed: no answer'],
      ['[KickoffRefresh] channel names failed: unexpected error'],
      ['[KickoffRefresh] schedule failed: no answer'],
      ['[KickoffRefresh] check failed: unexpected error'],
    ]);
    expect(console.error).not.toHaveBeenCalled();
  });
});

describe('backup restore', () => {
  async function backup() {
    const { importAllData } = await import('../../../utils/exportImport');
    const data = JSON.stringify({ version: 1, sources, settings: { epgRefreshHours: 6 },
      favorites: [{ streamId: 'a_1', sourceId: 'a', name: 'Restored' }] });
    vi.spyOn(bridge, 'openJsonFile').mockResolvedValue({ success: true, data });
    return importAllData;
  }

  it('discards the list if a restore completed during the download', async () => {
    const restore = await backup();
    reply = async () => {
      const result = await restore();
      h.done.push(result.error ?? 'restored');
      return RENAMED;
    };
    await run();
    expect(h.done[h.done.length - 1]).toBe('restored');
    expect(nameOf('a_1')).toBe('Restored');
  });

  it('lets a queued edit finish while a restore holds the gate', async () => {
    const restore = await backup();
    const save = bridge.updateSettings({ epgRefreshHours: 0 });
    const [edit, restored] = await Promise.all([save, restore()]);
    expect([edit.success, restored.success, h.hours]).toEqual([true, true, 6]);
    expect(adapter.dbEvents.syncMark).not.toBeNull();
  });

  it('lets a restore queued during a rename finish after it', async () => {
    const restore = await backup();
    let restoring;
    h.onNameWrite = () => { restoring = restore(); };
    await run();
    expect(await restoring).toEqual({ success: true });
    expect(h.done[0]).toBe('names written');
    expect(nameOf('a_1')).toBe('Restored');
  });

  it('releases the gate and write queue after a failed restore', async () => {
    const restore = await backup();
    const mark = adapter.dbEvents.syncMark;
    vi.spyOn(h.stored, 'save').mockRejectedValueOnce(new Error('failed'));
    expect((await restore()).success).toBe(false);
    expect(adapter.dbEvents.syncMark).toBeGreaterThan(mark!);
    await run();
    expect(nameOf('a_1')).toBe(RENAMED[0].name);
  });
});

it('ignores an older scheduled entry for a postponed match only', async () => {
  const postponed = cached(30, 'STATUS_POSTPONED', 'pre');
  const storeSchedule = (events: unknown[]) => localStorage.setItem('ynotv_kickoff_refresh_schedule',
    JSON.stringify({ readAt: NOW, events }));
  const event = { ...espn(30), status: 'STATUS_SCHEDULED' };
  storeSchedule([event]);
  await run([postponed]);
  expect(requests).toEqual([]);
  storeSchedule([event, { ...event, uid: event.uid + '2' }]);
  await run([postponed]);
  expect(toProvider()).toHaveLength(1);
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

describe('from the last check to the write', () => {
  it.each([
    ['source edit', () => bridge.saveSource({ ...source(), url: 'http://new' })],
    ['source removal', () => bridge.deleteSource('a')],
    ['settings change', () => bridge.updateSettings({ epgRefreshHours: 0 })],
  ])('waits for a %s that is still being saved, and then writes nothing', async (_name, save) => {
    reply = () => { void save(); return RENAMED; };
    await run();
    expect(toProvider()).toHaveLength(1);
    expect(nameOf('a_1')).toBe('EVENT 1');
  });

  it('keeps edits and syncs that start during the write waiting until it is done', async () => {
    const started: Promise<unknown>[] = [];
    h.onNameWrite = () => {
      started.push(bridge.saveSource({ ...source(), url: 'http://new' }),
        adapter.withSyncGate(async () => { h.done.push('sync started'); }));
    };
    await run();
    await Promise.all(started);
    expect(h.done[0]).toBe('names written');
    expect(h.done.slice(1).sort()).toEqual(['sources saved', 'sync started']);
  });

  it('lets syncs start again after a write that failed', async () => {
    h.onNameWrite = () => { throw new Error('locked'); };
    await run();
    expect(await adapter.withSyncGate(async () => 'ran')).toBe('ran');
  });

  it('asks nobody when a sync ran while the schedule was read', async () => {
    scheduleReply = async () => { await adapter.withSyncGate(async () => {}); return { events: [espn(30)] }; };
    await run([]);
    expect([toSchedule().length, toProvider().length]).toEqual([1, 0]);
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
    ['cached, postponed', () => match(30, { espnStatus: 'STATUS_POSTPONED' }), null],
    ['cached, postponed but still pre-match', () => cached(30, 'STATUS_POSTPONED', 'pre'), null],
    ['cached, postponed and closed', () => cached(30, 'STATUS_POSTPONED', 'post'), null],
    ['cached, cancelled', () => cached(30, 'STATUS_CANCELED', 'pre'), null],
    ['cached, finished', () => cached(30, 'STATUS_FULL_TIME', 'post'), null],
    ['cached, another league', () => match(30, { league: { id: 'soccer-eng.1' } }), null],
    ['scheduled, too early', null, () => espn(61)],
    ['scheduled, started', null, () => espn(0)],
    ['scheduled, postponed', null, () => espn(30, 'STATUS_POSTPONED')],
    ['scheduled, cancelled', null, () => espn(30, 'STATUS_CANCELED')],
    ['scheduled, another league', null, () => espn(30, 'STATUS_SCHEDULED', '700')],
  ])('does not refresh for a match that is %s', async (_name, inCache, event) => {
    scheduleReply = () => ({ events: event ? [event()] : [] });
    await run(inCache ? [inCache()] : []);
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

  it('keeps the schedule and its hourly limit across a restart', async () => {
    const restart = async () => { vi.resetModules(); await load(); seed(); };
    scheduleReply = () => new Promise(() => {}); // the app is closed while it waits for the answer
    void run([]);
    await vi.waitFor(() => expect(toSchedule()).toHaveLength(1));
    await restart();
    await run([]);
    expect(toSchedule()).toHaveLength(1);
    vi.setSystemTime(NOW + 60 * MIN);
    scheduleReply = () => ({ events: [espn(150)] });
    await run([]);
    await restart();
    vi.setSystemTime(NOW + 100 * MIN);
    await run([]);
    expect([toSchedule().length, toProvider().length]).toEqual([2, 1]);
  });

  it('asks nobody without a chosen football league', async () => {
    h.leagues = ['nfl'];
    await run();
    expect(requests).toEqual([]);
  });
});
