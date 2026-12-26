// A successful but empty provider reply (outage, login page, `[]`) must never delete rows:
// favourites, aliases and order live on the channel and category rows.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { tables, fakeDb, prefs, reply, raw, native, metaUpdates, invokeMock, clientErrors } = vi.hoisted(() => {
  type Row = Record<string, any>;
  const tables: Record<string, Row[]> = {
    channels: [], categories: [], vodCategories: [], vodMovies: [], vodSeries: [], vodEpisodes: [], sourcesMeta: [],
  };
  const keys: Record<string, string> = {
    channels: 'stream_id', categories: 'category_id', vodCategories: 'category_id', vodMovies: 'stream_id',
    vodSeries: 'series_id', vodEpisodes: 'id', sourcesMeta: 'source_id',
  };
  const collection = (name: string, match: (r: Row) => boolean) => {
    const self = {
      select: () => self,
      toArray: async () => tables[name].filter(match).map((r) => ({ ...r })),
      count: async () => tables[name].filter(match).length,
      delete: async () => { tables[name] = tables[name].filter((r) => !match(r)); },
    };
    return self;
  };
  const table = (name: string) => ({
    where: (field: string) => ({
      equals: (v: unknown) => collection(name, (r) => r[field] === v),
      anyOf: (vs: unknown[]) => collection(name, (r) => vs.includes(r[field])),
    }),
    whereRaw: (_sql: string, [sourceId, type]: string[]) =>
      collection(name, (r) => r.source_id === sourceId && (type === undefined || r.type === type)),
    get: async (id: string) => tables[name].find((r) => r[keys[name]] === id),
    toArray: async () => [...tables[name]],
    bulkDelete: async (ids: string[]) => { tables[name] = tables[name].filter((r) => !ids.includes(r[keys[name]])); },
    bulkPut: async (rows: Row[]) => put(name, rows),
  });
  const put = (name: string, rows: Row[]) => {
    for (const row of rows) {
      const at = tables[name].findIndex((r) => r[keys[name]] === row[keys[name]]);
      if (at >= 0) tables[name][at] = { ...tables[name][at], ...row };
      else tables[name].push({ ...row });
    }
  };
  const fakeDb: Record<string, any> = {
    dbPromise: Promise.resolve({ select: async () => [], execute: async () => ({ rowsAffected: 0 }) }),
    checkpoint: async () => {},
  };
  for (const name of Object.keys(tables)) fakeDb[name] = table(name);
  const prefs = new Map<string, Row>();
  fakeDb.prefs = { get: async (key: string) => prefs.get(key), put: async (row: Row) => { prefs.set(row.key, row); } };

  /** What the provider answers, whichever client asks. */
  const reply: { items: string[]; categories: string[] } = { items: [], categories: [] };
  /** Raw answers per API action: when set, the real Xtream and Stalker clients parse them. */
  const raw: { replies: Record<string, unknown> | null; m3u?: string } = { replies: null };
  /** What the native sync adds to its result, or the error it gives. */
  const native: { extra: Record<string, unknown>; error?: string } = { extra: {} };
  /** Base URLs that cannot be reached at all. */
  const clientErrors = new Set<string>();
  const metaUpdates: Row[] = [];
  const result = { inserted: 0, updated: 0 };
  const invokeMock = async (cmd: string, args: any): Promise<any> => {
    if (native.error && cmd.startsWith('sync_')) throw native.error;
    switch (cmd) {
      case 'sync_m3u_source':
      case 'sync_xtream_source':
        if (clientErrors.has(args.url ?? args.baseUrl)) throw 'unreachable';
        put('channels', reply.items.map((id) => ({ stream_id: id, source_id: 'src', name: id })));
        put('categories', reply.categories.map((id) => ({ category_id: id, source_id: 'src', category_name: id })));
        return { parsed_channel_ids: [...reply.items], parsed_category_ids: [...reply.categories], ...native.extra };
      case 'sync_xtream_vod_movies':
      case 'sync_xtream_vod_series': {
        const movies = cmd.endsWith('movies');
        put(movies ? 'vodMovies' : 'vodSeries',
          reply.items.map((id) => ({ [movies ? 'stream_id' : 'series_id']: id, source_id: 'src', name: id })));
        const type = movies ? 'movie' : 'series';
        const ids = reply.categories.map((id) => `${type}-${id}`);
        put('vodCategories', ids.map((id) => ({ category_id: id, source_id: 'src', name: id, type })));
        return { parsed_content_ids: [...reply.items], parsed_category_ids: ids, content: result, categories: result, ...native.extra };
      }
      case 'bulk_upsert_channels':
        // As the SQL does: an empty membership does not replace the stored one
        put('channels', args.channels.map(({ category_ids, ...ch }: Row) => category_ids === '[]' ? ch : { ...ch, category_ids }));
        return result;
      case 'bulk_upsert_categories': put('categories', args.categories); return result;
      case 'bulk_upsert_movies': put('vodMovies', args.movies); return result;
      case 'bulk_upsert_series': put('vodSeries', args.series); return result;
      case 'bulk_delete_channels': await fakeDb.channels.bulkDelete(args.streamIds); return args.streamIds.length;
      case 'bulk_delete_categories': await fakeDb.categories.bulkDelete(args.categoryIds); return args.categoryIds.length;
      case 'read_local_playlist_file':
        if (raw.m3u === undefined) throw 'file not found';
        return raw.m3u;
      case 'update_source_meta': metaUpdates.push(args.meta); return undefined;
      default: return [];
    }
  };
  return { tables, fakeDb, prefs, reply, raw, native, metaUpdates, invokeMock, clientErrors };
});

vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: (url: string) => globalThis.fetch(url) }));
vi.mock('../../db', () => ({ db: fakeDb, restoreUserCustomizations: async () => {} }));
vi.mock('@ynotv/local-adapter', async () => {
  // By path, so this checkout's client is tested even when node_modules is linked from another one.
  const actual = {
    ...await import('../../../../local-adapter/src/xtream-client'),
    ...await import('../../../../local-adapter/src/stalker-client'),
    ...await import('../../../../local-adapter/src/m3u-parser'),
  };
  const channels = () => reply.items.map((id) => ({ stream_id: id, source_id: 'src', name: id, category_ids: [] }));
  const categories = () => reply.categories.map((id) => ({ category_id: id, source_id: 'src', category_name: id }));
  const vodCategories = (type: string) => reply.categories.map((id) => ({ category_id: `${type}-${id}`, category_name: id }));
  class Client {
    constructor(private config: { baseUrl: string }) {}
    testConnection = async () => ({ success: !clientErrors.has(this.config.baseUrl), error: 'unreachable' });
    private vod = <T,>(rows: T) => {
      if (clientErrors.has(this.config.baseUrl)) throw new Error('unreachable');
      return rows;
    };
    ensureToken = async () => {};
    getUserInfo = async () => ({});
    getAccountInfo = async () => ({});
    getLiveCategories = async () => categories();
    getLiveStreams = async () => channels();
    getVodCategories = async () => this.vod(vodCategories('movie'));
    getVodStreams = async () => reply.items.map((id) => ({ stream_id: id, source_id: 'src', name: id }));
    getSeriesCategories = async () => this.vod(vodCategories('series'));
    getSeries = async () => reply.items.map((id) => ({ series_id: id, source_id: 'src', name: id }));
    getSeriesInfo = async () => reply.items.length === 0 ? [] : [{
      season_number: 1, episodes: reply.items.map((id, i) => ({ id, title: id, episode_num: i + 1, season_num: 1 })),
    }];
  }
  return {
    parseM3U: actual.parseM3U,
    extractXtreamStreamId: actual.extractXtreamStreamId,
    fetchAndParseM3U: async (url: string, sourceId: string) => raw.m3u === undefined
      ? { channels: channels(), categories: categories() } : actual.fetchAndParseM3U(url, sourceId),
    XtreamClient: class {
      constructor(config: any, sourceId: string) {
        return raw.replies ? new actual.XtreamClient(config, sourceId) : new Client(config);
      }
    },
    StalkerClient: class {
      constructor(config: any, sourceId: string) {
        return raw.replies ? new actual.StalkerClient(config, sourceId) : new Client(config);
      }
    },
  };
});

import { enrichM3uWithXtreamCatchup, syncSeriesEpisodes, syncSource, syncVodForSource, syncVodMovies, syncVodSeries } from '../../db/sync';

const source = (type: string, over: Record<string, unknown> = {}) => ({
  id: 'src', name: 'Provider', type, url: 'http://main', enabled: true, user_agent: 'test',
  username: 'u', password: 'p', mac: '00:1A:79:00:00:00', auto_load_epg: false, ...over,
}) as any;

const ids = (name: string, key: string) => tables[name].map((r) => r[key]).sort();
const stamped = (field: string) => metaUpdates.some((m) => m[field]);

beforeEach(() => {
  for (const name of Object.keys(tables)) tables[name] = [];
  metaUpdates.length = 0;
  clientErrors.clear();
  raw.replies = null;
  raw.m3u = undefined;
  prefs.clear();
  native.extra = {};
  native.error = undefined;
  reply.items = [];
  reply.categories = [];
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe.each([
  ['native M3U', 'm3u', true],
  ['native Xtream', 'xtream', true],
  ['JS M3U', 'm3u', false],
  ['JS Xtream', 'xtream', false],
  ['JS Stalker', 'stalker', false],
])('live sync, %s', (_name, type, native) => {
  beforeEach(() => { (window as any).__TAURI__ = native ? {} : undefined; });

  const seed = () => {
    tables.channels = [
      { stream_id: 'ch1', source_id: 'src', name: 'ch1', is_favorite: 1, alias: 'Mine' },
      { stream_id: 'ch2', source_id: 'src', name: 'ch2' },
      { stream_id: 'other', source_id: 'src2', name: 'other' },
    ];
    tables.categories = [
      { category_id: 'cat1', source_id: 'src', category_name: 'cat1', display_order: 4 },
      { category_id: 'cat2', source_id: 'src', category_name: 'cat2', display_order: 5 },
    ];
  };

  it('keeps everything and reports an error when the reply is empty', async () => {
    seed();
    const before = structuredClone({ c: tables.channels, g: tables.categories });

    const result = await syncSource(source(type));

    expect({ c: tables.channels, g: tables.categories }).toEqual(before);
    expect(result.success).toBe(false);
    expect(result.error).toBeTruthy();
    expect(stamped('last_synced')).toBe(false);
    expect(metaUpdates.some((m) => m.error)).toBe(true);
  });

  it('keeps the channels when only categories came back', async () => {
    seed();
    reply.categories = ['cat1', 'cat2'];

    const result = await syncSource(source(type));

    expect(ids('channels', 'stream_id')).toEqual(['ch1', 'ch2', 'other']);
    expect(result.success).toBe(false);
    expect(stamped('last_synced')).toBe(false);
  });

  it('keeps the categories when only channels came back', async () => {
    seed();
    reply.items = ['ch1', 'ch3'];

    const result = await syncSource(source(type));

    expect(result.error).toBeUndefined();
    expect(ids('categories', 'category_id')).toEqual(['cat1', 'cat2']);
    expect(ids('channels', 'stream_id')).toEqual(['ch1', 'ch2', 'ch3', 'other']);
  });

  it('still removes what a real reply no longer lists', async () => {
    seed();
    reply.items = ['ch1'];
    reply.categories = ['cat1'];

    const result = await syncSource(source(type));

    expect(result.success).toBe(true);
    expect(ids('channels', 'stream_id')).toEqual(['ch1', 'other']);
    expect(ids('categories', 'category_id')).toEqual(['cat1']);
    expect(stamped('last_synced')).toBe(true);
  });

  it('accepts a new source that is really empty', async () => {
    const result = await syncSource(source(type));

    expect(result.success).toBe(true);
    expect(stamped('last_synced')).toBe(true);
  });

  it('stays stale when the backup URL then fails too', async () => {
    seed();
    clientErrors.add('http://backup');

    const result = await syncSource(source(type === 'm3u' ? 'xtream' : type, { backup_urls: ['http://backup'] }));

    expect(result.success).toBe(false);
    expect(stamped('last_synced')).toBe(false);
  });

  const withBackup = () => source(type === 'm3u' ? 'xtream' : type, { backup_urls: ['http://backup'] });

  it('stays stale and keeps its counts when the main URL is down and the backup is empty', async () => {
    seed();
    clientErrors.add('http://main');

    const result = await syncSource(withBackup());

    expect(result.success).toBe(false);
    expect(ids('channels', 'stream_id')).toEqual(['ch1', 'ch2', 'other']);
    expect(metaUpdates).toEqual([{ source_id: 'src', error: expect.any(String) }]);
  });

  it('is marked as tried with zero counts when no URL can be reached', async () => {
    seed();
    clientErrors.add('http://main').add('http://backup');

    const result = await syncSource(withBackup());

    expect(result.success).toBe(false);
    expect(ids('channels', 'stream_id')).toEqual(['ch1', 'ch2', 'other']);
    expect(metaUpdates[metaUpdates.length - 1]).toMatchObject({
      source_id: 'src', last_synced: expect.any(String), channel_count: 0, category_count: 0, error: expect.any(String),
    });
  });
});

it('a VOD-only source still drops its live rows', async () => {
  (window as any).__TAURI__ = undefined;
  tables.channels = [{ stream_id: 'ch1', source_id: 'src', name: 'ch1' }];

  const result = await syncSource(source('xtream', { vod_only: true }));

  expect(result.success).toBe(true);
  expect(tables.channels).toEqual([]);
});

describe.each([
  ['native Xtream', 'xtream', true],
  ['JS Xtream', 'xtream', false],
  ['JS Stalker', 'stalker', false],
])('VOD sync, %s', (_name, type, native) => {
  beforeEach(() => { (window as any).__TAURI__ = native ? {} : undefined; });

  const seedCategories = () => {
    tables.vodCategories = ['movie', 'series'].flatMap((t) =>
      ['a', 'b'].map((id) => ({ category_id: `${t}-${id}`, source_id: 'src', name: id, type: t, enabled: 0 })));
  };
  const seedItems = () => {
    tables.vodMovies = [{ stream_id: 'v1', source_id: 'src', name: 'v1', tmdb_id: 7 }];
    tables.vodSeries = [{ series_id: 'v1', source_id: 'src', name: 'v1', tmdb_id: 8 }];
  };
  const snapshot = () => structuredClone([tables.vodCategories, tables.vodMovies, tables.vodSeries]);

  it.each([
    ['with cached titles', true],
    ['with categories only', false],
  ])('keeps everything and reports an error when the reply is empty, %s', async (_n, withItems) => {
    seedCategories();
    if (withItems) seedItems();
    const before = snapshot();

    const result = await syncVodForSource(source(type));

    expect(snapshot()).toEqual(before);
    expect(result.success).toBe(false);
    expect(result.error).toBeTruthy();
    expect(stamped('vod_last_synced')).toBe(false);
  });

  it('accepts a source that really has no VOD', async () => {
    const result = await syncVodForSource(source(type));

    expect(result.success).toBe(true);
    expect(stamped('vod_last_synced')).toBe(true);
  });

  it('still removes categories a real reply no longer lists', async () => {
    seedCategories();
    reply.categories = ['a'];
    reply.items = ['v1'];

    const result = await syncVodForSource(source(type));

    expect(result.success).toBe(true);
    expect(ids('vodCategories', 'category_id')).toEqual(['movie-a', 'series-a']);
  });

  // Stalker loads titles per category on demand, so its reply is categories only.
  it.skipIf(type === 'stalker')('keeps the categories when only titles came back', async () => {
    seedCategories();
    seedItems();
    reply.items = ['v1', 'v2'];

    const result = await syncVodForSource(source(type));

    expect(result.success).toBe(true);
    expect(tables.vodCategories).toHaveLength(4);
    expect(ids('vodMovies', 'stream_id')).toEqual(['v1', 'v2']);
  });

  it.skipIf(type === 'stalker')('reports an error when only categories came back', async () => {
    seedCategories();
    seedItems();
    reply.categories = ['a', 'b'];

    const result = await syncVodForSource(source(type));

    expect(result.success).toBe(false);
    expect(stamped('vod_last_synced')).toBe(false);
    expect(ids('vodMovies', 'stream_id')).toEqual(['v1']);
    expect(ids('vodSeries', 'series_id')).toEqual(['v1']);
  });

  it.runIf(type === 'stalker')('does not call lazily loaded titles an empty reply', async () => {
    seedCategories();
    seedItems();
    reply.categories = ['a', 'b'];

    const result = await syncVodForSource(source(type));

    expect(result.success).toBe(true);
    expect(ids('vodMovies', 'stream_id')).toEqual(['v1']);
  });

  // The native Xtream sync has its own request and falls back to this client.
  it.skipIf(native)('stays stale and keeps everything when the request fails without a backup URL', async () => {
    seedCategories();
    seedItems();
    const before = snapshot();
    clientErrors.add('http://main');

    const result = await syncVodForSource(source(type));

    expect(snapshot()).toEqual(before);
    expect(result).toMatchObject({ success: false, error: 'unreachable' });
    expect(metaUpdates).toEqual([]);
  });

  it.runIf(type === 'stalker').each([
    ['movies', 'vodMovies'],
    ['series', 'vodSeries'],
  ])('reports an error for an empty reply when only cached %s are left', async (_n, name) => {
    seedItems();
    for (const other of ['vodMovies', 'vodSeries']) if (other !== name) tables[other] = [];
    const before = snapshot();

    const result = await syncVodForSource(source(type));

    expect(snapshot()).toEqual(before);
    expect(result.success).toBe(false);
    expect(stamped('vod_last_synced')).toBe(false);
  });
});

describe('malformed Xtream replies, parsed by the real client', () => {
  const rows = {
    get_live_categories: [{ category_id: '1', category_name: 'c' }],
    get_live_streams: [{ stream_id: 1, name: 'a', category_id: '1' }],
    get_vod_categories: [{ category_id: '1', category_name: 'c' }],
    get_vod_streams: [{ stream_id: 1, name: 'a', category_id: '1' }],
    get_series_categories: [{ category_id: '1', category_name: 'c' }],
    get_series: [{ series_id: 1, name: 'a', category_id: '1' }],
  };
  const seed = () => {
    tables.channels = ['src_1', 'src_2'].map((id) => ({ stream_id: id, source_id: 'src', name: id }));
    tables.categories = [{ category_id: 'src_1', source_id: 'src', category_name: 'c', display_order: 0 }];
    tables.vodMovies = ['src_1', 'src_2'].map((id) => ({ stream_id: id, source_id: 'src', name: id }));
    tables.vodSeries = ['src_1', 'src_2'].map((id) => ({ series_id: id, source_id: 'src', name: id }));
    tables.vodCategories = [
      { category_id: 'src_vod_1', source_id: 'src', name: 'c', type: 'movie' },
      { category_id: 'src_series_1', source_id: 'src', name: 'c', type: 'series' },
    ];
  };

  beforeEach(() => {
    (window as any).__TAURI__ = undefined;
    vi.stubGlobal('fetch', async (url: string) => {
      const action = new URL(url).searchParams.get('action');
      return { ok: true, json: async () => action ? raw.replies![action] : { user_info: { auth: 1 } } };
    });
    seed();
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each([
    ['get_live_categories', { data: [] }],
    ['get_live_streams', { data: [] }],
    ['get_live_streams', '<html>'],
    ['get_live_streams', { error: 'maintenance' }],
    ['get_live_categories', { message: 'maintenance' }],
    ['get_live_streams', { user_info: { auth: 0 } }],
  ])('%s: %j keeps the counts and leaves the source stale', async (action, bad) => {
    raw.replies = { ...rows, [action]: bad };
    const result = await syncSource(source('xtream'));
    expect(result.success).toBe(false);
    expect(metaUpdates).toEqual([{ source_id: 'src', error: expect.any(String) }]);
  });

  it.each([
    ['a list request', (url: string) => url.includes('action=get_live_streams')],
    ['the login request', (url: string) => !url.includes('action=')],
  ])('an HTML page for %s keeps the counts too', async (_name, isHtml) => {
    raw.replies = rows;
    vi.stubGlobal('fetch', async (url: string) => ({
      ok: true,
      json: async () => {
        if (isHtml(url)) throw new SyntaxError('Unexpected token <');
        const action = new URL(url).searchParams.get('action') as keyof typeof rows | null;
        return action ? rows[action] : { user_info: { auth: 1 } };
      },
    }));
    const result = await syncSource(source('xtream'));
    expect(result.success).toBe(false);
    expect(metaUpdates).toEqual([{ source_id: 'src', error: expect.any(String) }]);
  });

  it('a reply the native sync refuses goes through this client and deletes nothing', async () => {
    (window as any).__TAURI__ = {};
    native.error = 'Unexpected reply from the provider: no entry has an ID';
    raw.replies = { ...rows, get_live_streams: [{ stream_id: '' }] };
    const before = structuredClone(tables);
    const result = await syncSource(source('xtream'));
    expect(result.success).toBe(false);
    expect(tables).toEqual(before);
    expect(metaUpdates).toEqual([{ source_id: 'src', error: expect.stringContaining('no entry has a stream_id') }]);
  });

  it('a mixed live list keeps its valid rows and deletes nothing', async () => {
    raw.replies = {
      ...rows,
      get_live_streams: [{ stream_id: 1, name: 'new name', category_id: '2' }, { stream_id: 3, name: 'c', category_id: '2' }, { stream_id: null }],
      get_live_categories: [{ category_id: '2', category_name: 'd' }, { category_id: '' }],
    };
    const result = await syncSource(source('xtream'));
    expect(result.error).toBeUndefined();
    expect(ids('channels', 'stream_id')).toEqual(['src_1', 'src_2', 'src_3']);
    expect(tables.channels[0].name).toBe('new name');
    expect(ids('categories', 'category_id')).toEqual(['src_1', 'src_2']);
    expect(metaUpdates[0]).toMatchObject({ channel_count: 3, category_count: 2 });
  });

  it('a mixed channel list protects related categories', async () => {
    raw.replies = {
      ...rows, get_live_streams: [{ stream_id: 1, name: 'a', category_id: '2' }, {}], get_live_categories: [{ category_id: '2', category_name: 'd' }],
    };
    await syncSource(source('xtream'));
    expect(ids('channels', 'stream_id')).toEqual(['src_1', 'src_2']);
    expect(ids('categories', 'category_id')).toEqual(['src_1', 'src_2']);
  });

  it('an incomplete category list protects live and VOD items', async () => {
    const cats = [...rows.get_live_categories, {}];
    raw.replies = { ...rows, get_live_categories: cats, get_series_categories: cats, get_vod_categories: cats };
    await syncSource(source('xtream'));
    await syncVodForSource(source('xtream'));
    for (const key of ['channels', 'vodMovies', 'vodSeries']) expect(tables[key]).toHaveLength(2);
  });

  it('a channel without a category keeps its stored one, and a removed neighbour is still pruned', async () => {
    tables.channels[0].category_ids = ['src_1'];
    raw.replies = { ...rows, get_live_streams: [{ stream_id: 1, name: 'new name' }] };
    await syncSource(source('xtream'));
    expect(tables.channels).toHaveLength(1);
    expect(tables.channels[0]).toMatchObject({ stream_id: 'src_1', name: 'new name', category_ids: ['src_1'] });
  });

  it('a few odd rows do not stop a healthy list from being stored and pruned', async () => {
    const odd = (id: string) => [
      { [id]: 1, name: 'a', category_id: '1' }, { [id]: 3, name: 'no category', category_id: null },
      { [id]: 2, name: '', category_id: '1' }, { [id]: 1, name: 'again', category_id: '1' },
    ];
    const cats = [{ category_id: '1', category_name: 'c' }, { category_id: '5', category_name: '' }];
    raw.replies = {
      get_live_categories: cats, get_vod_categories: cats, get_series_categories: cats,
      get_live_streams: odd('stream_id'), get_vod_streams: odd('stream_id'), get_series: odd('series_id'),
    };
    // 2 has lost its name, 9 and category 8 are really gone, category 5 has lost its name
    Object.assign(tables.channels[1], { is_favorite: 1, alias: 'Mine' });
    tables.channels.push({ stream_id: 'src_9', source_id: 'src', name: 'gone' });
    tables.vodMovies.push({ stream_id: 'src_9', source_id: 'src', name: 'gone' });
    tables.vodSeries.push({ series_id: 'src_9', source_id: 'src', name: 'gone' });
    for (const id of ['5', '8']) {
      tables.categories.push({ category_id: `src_${id}`, source_id: 'src', category_name: id });
      tables.vodCategories.push({ category_id: `src_vod_${id}`, source_id: 'src', name: id, type: 'movie' });
      tables.vodCategories.push({ category_id: `src_series_${id}`, source_id: 'src', name: id, type: 'series' });
    }

    expect((await syncSource(source('xtream'))).success).toBe(true);
    expect((await syncVodForSource(source('xtream'))).success).toBe(true);

    expect(ids('channels', 'stream_id')).toEqual(['src_1', 'src_2', 'src_3']);
    expect(tables.channels[1]).toEqual({ stream_id: 'src_2', source_id: 'src', name: 'src_2', is_favorite: 1, alias: 'Mine' });
    expect(ids('vodMovies', 'stream_id')).toEqual(['src_1', 'src_2', 'src_3']);
    expect(ids('vodSeries', 'series_id')).toEqual(['src_1', 'src_2', 'src_3']);
    expect(ids('categories', 'category_id')).toEqual(['src_1', 'src_5']);
    expect(ids('vodCategories', 'category_id')).toEqual(['src_series_1', 'src_series_5', 'src_vod_1', 'src_vod_5']);
    expect(metaUpdates[0]).toMatchObject({ channel_count: 3, category_count: 2 });
  });

  it('leaves missing title dates to the insert in SQLite', async () => {
    raw.replies = rows;
    expect((await syncVodForSource(source('xtream'))).success).toBe(true);
    for (const table of ['vodMovies', 'vodSeries']) {
      expect(tables[table][0].name).toBe('a');
      expect(tables[table][0].added).toBeUndefined();
    }
  });

  it('a favourite and disabled state changed during fetch survive a rename', async () => {
    raw.replies = rows;
    vi.stubGlobal('fetch', async (url: string) => {
      const action = new URL(url).searchParams.get('action') as keyof typeof rows;
      Object.assign(tables.channels[0], { is_favorite: 1, enabled: 0 });
      return { ok: true, json: async () => action ? rows[action] : { user_info: { auth: 1 } } };
    });
    await syncSource(source('xtream'));
    expect(tables.channels[0]).toMatchObject({ name: 'a', is_favorite: 1, enabled: 0 });
  });

  it.each([503, 200])('login error HTTP %i preserves counts', async status => {
    raw.replies = rows;
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.startsWith('http://backup')) throw new Error('offline');
      return { status, ok: status === 200, json: async () => ({ user_info: {} }) };
    });
    await syncSource(source('xtream', { backup_urls: ['http://backup'] }));
    expect(metaUpdates).toEqual([{ source_id: 'src', error: expect.any(String) }]);
  });

  it.each([true, false])('encodes guide credentials from server_info (native %s)', async isNative => {
    (window as any).__TAURI__ = isNative ? {} : undefined;
    raw.replies = rows;
    reply.items = ['src_1'];
    reply.categories = ['src_1'];
    vi.stubGlobal('fetch', async (url: string) => {
      const action = new URL(url).searchParams.get('action') as keyof typeof rows;
      return { ok: true, json: async () => action ? rows[action] : {
        user_info: { auth: 1 }, server_info: { url: 'guide.test', server_protocol: 'https', port: '443' },
      } };
    });
    const result = await syncSource(source('xtream', { username: 'u+v', password: 'a&b#c' }));
    expect(result.success).toBe(true);
    expect(metaUpdates).toContainEqual(expect.objectContaining({
      epg_url: 'https://guide.test/xmltv.php?username=u%2Bv&password=a%26b%23c',
    }));
  });

  it.each([true, false])('a wrong password is named as such and preserves counts (native %s)', async isNative => {
    (window as any).__TAURI__ = isNative ? {} : undefined;
    raw.replies = rows;
    vi.stubGlobal('fetch', async () => ({ status: 200, ok: true, json: async () => ({ user_info: { auth: 0 } }) }));
    const before = structuredClone(tables);
    const result = await syncSource(source('xtream'));
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/authentication/i);
    expect(tables).toEqual(before);
    expect(metaUpdates).toEqual([{ source_id: 'src', error: result.error }]);
  });

  it('mixed VOD lists keep their valid rows and delete nothing', async () => {
    raw.replies = {
      ...rows,
      get_vod_streams: [{ stream_id: 3, name: 'c', category_id: '2' }, { stream_id: '' }],
      get_vod_categories: [{ category_id: '2', category_name: 'd' }, {}],
      get_series: [{ series_id: 3, name: 'c', category_id: '2' }, { series_id: {} }],
      get_series_categories: [{ category_id: '2', category_name: 'd' }, null],
    };
    const result = await syncVodForSource(source('xtream'));
    expect(result.success).toBe(true);
    expect(ids('vodMovies', 'stream_id')).toEqual(['src_1', 'src_2', 'src_3']);
    expect(ids('vodSeries', 'series_id')).toEqual(['src_1', 'src_2', 'src_3']);
    expect(ids('vodCategories', 'category_id')).toEqual(['src_series_1', 'src_series_2', 'src_vod_1', 'src_vod_2']);
    expect(result).toMatchObject({ movieCount: 3, seriesCount: 3, movieCategoryCount: 2, seriesCategoryCount: 2 });
    expect(metaUpdates[0]).toMatchObject({ vod_movie_count: 3, vod_series_count: 3 });
  });

  it('a failed category write leaves the saved VOD categories in place', async () => {
    raw.replies = rows;
    const before = structuredClone(tables.vodCategories);
    const write = vi.spyOn(fakeDb.vodCategories, 'bulkPut').mockRejectedValue(new Error('database is locked'));
    const result = await syncVodForSource(source('xtream'));
    write.mockRestore();
    expect(result).toMatchObject({ success: false, error: 'database is locked' });
    expect(tables.vodCategories).toEqual(before);
  });

  it.each(['get_live_categories', 'get_live_streams'])('%s: writes and deletes nothing', async (action) => {
    raw.replies = { ...rows, [action]: { data: [] } };
    const before = structuredClone(tables);

    const result = await syncSource(source('xtream'));

    expect(result.success).toBe(false);
    expect(tables).toEqual(before);
  });

  it.each([
    ['get_vod_categories', 'vodMovies', 'movie'],
    ['get_vod_streams', 'vodMovies', 'movie'],
    ['get_series_categories', 'vodSeries', 'series'],
    ['get_series', 'vodSeries', 'series'],
  ])('%s: writes and deletes nothing', async (action, name, type) => {
    raw.replies = { ...rows, [action]: { data: [] } };
    const part = () => structuredClone([tables[name], tables.vodCategories.filter((c) => c.type === type)]);
    const before = part();

    const result = await syncVodForSource(source('xtream'));

    expect(result.success).toBe(false);
    expect(part()).toEqual(before);
    expect(stamped('vod_last_synced')).toBe(false);
  });
});

describe('M3U playlists, parsed by the real parser', () => {
  const entry = (id: string, url = `http://x/${id}`) => `#EXTINF:-1 tvg-id="${id}" group-title="${id}",${id}\n${url}\n`;
  beforeEach(() => {
    (window as any).__TAURI__ = undefined;
    vi.stubGlobal('fetch', async () => new Response(raw.m3u));
    tables.channels = ['a', 'gone'].map((id) => ({ stream_id: `src_${id}`, source_id: 'src', name: id, is_favorite: 1 }));
    tables.categories = ['a', 'gone'].map((id) => ({ category_id: `src_${id}`, source_id: 'src', category_name: id, display_order: 4 }));
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('refreshes a shared favourite past a heading but rejects a shifted backup', async () => {
    const a = entry('a');
    const b = entry('a', 'http://x/b').replace(',a', ',B');
    const refresh = async (body: string) => {
      raw.m3u = '#EXTM3U\n#EXTINF:-1,== UK ==\n' + body;
      await syncSource(source('m3u'));
      return tables.channels.find(r => r.stream_id === 'src_a');
    };
    Object.assign(tables.channels[0], { direct_url: 'http://x/a', epg_channel_id: 'a' });
    await refresh(a + b);
    const rotated = (a + b).replace(/http:\/\/x/g, 'http://new');
    const saved = { name: 'a', direct_url: 'http://new/a', is_favorite: 1 };
    expect(await refresh(rotated)).toMatchObject(saved);
    for (const body of [b, b + a, a + b + 'http://orphan\n', '#EXTINF:broken\n' + a + b,
      a.replace('/x/a', '/new/b') + b]) {
      expect(await refresh(body), body).toMatchObject(saved);
    }
  });

  it('keeps both saved URLs when a shared tvg-id loses its first URL', async () => {
    const b = entry('a', 'http://x/b').replace(',a', ',B');
    raw.m3u = `#EXTM3U\n${entry('a')}${b}`;
    await syncSource(source('m3u'));
    const saved = () => tables.channels.map(({ stream_id, direct_url, name, is_favorite }) =>
      [stream_id, direct_url, name, is_favorite]);
    const before = saved();
    expect(before).toHaveLength(2);
    for (const url of ['http://x/b', 'http://x/unknown']) {
      raw.m3u = `#EXTM3U\n#EXTINF:-1 tvg-id="a",a\n${b.replace('http://x/b', url)}`;
      await syncSource(source('m3u'));
      expect(saved()).toEqual(before);
    }
  });

  it('preserves favourites and URL hashes across scheme case changes', async () => {
    const refresh = async (scheme: string) => {
      raw.m3u = `#EXTM3U\n${entry('a')}#EXTINF:-1,B\n${scheme}://host/B\n`;
      expect((await syncSource(source('m3u'))).success).toBe(true);
    };
    await refresh('https');
    const b = tables.channels.find(r => r.name === 'B')!;
    b.is_favorite = 1;
    await refresh('HTTPS');
    expect(tables.channels.find(r => r.stream_id === b.stream_id))
      .toMatchObject({ direct_url: 'https://host/B', is_favorite: 1 });
  });

  it('prunes normally when the only oddity is a URL the app cannot play', async () => {
    raw.m3u = `#EXTM3U\n${entry('a')}${entry('multicast', 'udp://@239.0.0.1:1')}${entry('b')}`;
    expect((await syncSource(source('m3u'))).success).toBe(true);
    expect(ids('channels', 'stream_id')).toEqual(['src_a', 'src_b']);
    expect(ids('categories', 'category_id')).toEqual(['src_a', 'src_b']);
  });

  it.each([
    ['a heading', `#EXTINF:-1,== UK ==\n${entry('a')}${entry('multicast', 'udp://@239.0.0.1:1')}${entry('b')}`],
    ['a cut-off end', `${entry('a')}${entry('b')}#EXTINF:-1 tvg-id="gone",go`],
  ])('stores the valid channels and deletes nothing with %s', async (_name, m3u) => {
    raw.m3u = `#EXTM3U\n${m3u}`;
    expect((await syncSource(source('m3u'))).success).toBe(true);
    expect(ids('channels', 'stream_id')).toEqual(['src_a', 'src_b', 'src_gone']);
    expect(ids('categories', 'category_id')).toEqual(['src_a', 'src_b', 'src_gone']);
  });

  it.each([true, false])('reports a playlist cut off before its first channel (source has data: %s)', async (seeded) => {
    if (!seeded) tables.channels = tables.categories = [];
    raw.m3u = '#EXTM3U\n#EXTINF:-1 tvg-id="a",a';
    const before = structuredClone(tables);
    expect((await syncSource(source('m3u'))).success).toBe(false);
    expect(tables).toEqual(before);
    expect(stamped('last_synced')).toBe(false);
  });

  it('a local file replaces the kept copy only when it is whole', async () => {
    (window as any).__TAURI__ = {};
    const local = source('m3u', { url: 'file:/tmp/list.m3u' });
    const whole = raw.m3u = `#EXTM3U\n${entry('a')}${entry('gone')}`;
    await syncSource(local);
    expect([...prefs.values()].map((r) => r.value)).toEqual([whole]);
    raw.m3u = `#EXTM3U\n${entry('a')}#EXTINF:-1 tvg-id="gone",go`;
    expect((await syncSource(local)).success).toBe(true);
    expect([...prefs.values()].map((r) => r.value)).toEqual([whole]);
    expect(ids('channels', 'stream_id')).toEqual(['src_a', 'src_gone']);
  });

  it('an older kept copy deletes nothing that was added to the file later', async () => {
    (window as any).__TAURI__ = {};
    const local = source('m3u', { url: 'file:/tmp/list.m3u' });
    raw.m3u = `#EXTM3U\n${entry('a')}`;
    await syncSource(local);
    expect(ids('channels', 'stream_id')).toEqual(['src_a']);
    // The heading makes the list incomplete, so the kept copy still lacks "c"
    raw.m3u = `#EXTM3U\n#EXTINF:-1,== UK ==\n${entry('a', 'http://new/a').replace(',a', ',Edited')}${entry('c')}`;
    await syncSource(local);
    tables.categories.find(r => r.category_id === 'src_a')!.category_name = 'Edited group';
    tables.channels.find((r) => r.stream_id === 'src_c')!.is_favorite = 1;

    raw.m3u = undefined; // moved or deleted
    await syncSource(local);
    expect(ids('channels', 'stream_id')).toEqual(['src_a', 'src_c']);
    expect(ids('categories', 'category_id')).toEqual(['src_a', 'src_c']);
    expect(tables.channels.find((r) => r.stream_id === 'src_c')!.is_favorite).toBe(1);
    expect(tables.channels.find(r => r.stream_id === 'src_a'))
      .toMatchObject({ name: 'Edited', direct_url: 'http://new/a' });
    expect(tables.categories.find(r => r.category_id === 'src_a')!.category_name).toBe('Edited group');
    tables.channels = tables.channels.filter(r => r.stream_id !== 'src_a');
    await syncSource(local);
    expect(ids('channels', 'stream_id')).toEqual(['src_a', 'src_c']);
    expect(tables.categories.find(r => r.category_id === 'src_a')!.category_name).toBe('Edited group');
  });

  it('adding catch-up data keeps the incomplete mark', async () => {
    raw.replies = {};
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify([{ stream_id: 1, name: 'a', category_id: '1', tv_archive: 1 }])));
    const channels = Object.assign([{ stream_id: 'src_a', name: 'a', direct_url: 'http://x/a' }], { incomplete: true }) as any;
    const enriched = await enrichM3uWithXtreamCatchup(
      source('m3u', { xtream_catchup: { url: 'http://xc', username: 'u', password: 'p' } }), channels);
    expect(enriched[0].tv_archive).toBe(1);
    expect((enriched as any).incomplete).toBe(true);
  });
});

describe('Stalker episodes', () => {
  const episode = (id: string) => ({ id, series_id: 's1', title: id });
  beforeEach(() => {
    (window as any).__TAURI__ = undefined;
    tables.vodSeries = [{ series_id: 's1', source_id: 'src', name: 's1', direct_url: 'stalker_series:55:ffmpeg http://x' }];
  });

  it('keeps cached episodes when the season reply is empty', async () => {
    tables.vodEpisodes = [episode('e1'), episode('e2')];
    await syncSeriesEpisodes(source('stalker'), 's1');
    expect(tables.vodEpisodes).toEqual([episode('e1'), episode('e2')]);
  });

  it('still offers a single-video series as one episode, also the second time', async () => {
    await syncSeriesEpisodes(source('stalker'), 's1');
    expect(await syncSeriesEpisodes(source('stalker'), 's1')).toBe(1);
    expect(ids('vodEpisodes', 'id')).toEqual(['s1_ep_1']);
  });

  it('still removes episodes a real reply no longer lists', async () => {
    tables.vodEpisodes = [episode('e1'), episode('e2')];
    reply.items = ['e2', 'e3'];
    await syncSeriesEpisodes(source('stalker'), 's1');
    expect(ids('vodEpisodes', 'id')).toEqual(['e2', 'e3']);
  });
});

describe('native Xtream lists that dropped rows', () => {
  beforeEach(() => { (window as any).__TAURI__ = {}; });

  it.each(['categories_incomplete', 'channels_incomplete'])(
    'deletes nothing from an incomplete live list (%s)', async flag => {
    tables.channels = ['a', 'b'].map((id) => ({ stream_id: id, source_id: 'src', name: id }));
    tables.categories = ['a', 'b'].map((id) => ({ category_id: id, source_id: 'src', category_name: id }));
    reply.items = ['a'];
    reply.categories = ['a'];
    native.extra = { [flag]: true };
    expect((await syncSource(source('xtream'))).success).toBe(true);
    expect(ids('channels', 'stream_id')).toEqual(['a', 'b']);
    expect(ids('categories', 'category_id')).toEqual(['a', 'b']);
    expect(metaUpdates[0]).toMatchObject({ channel_count: 2, category_count: 2 });
  });

  it.each(['categories_incomplete', 'content_incomplete'])(
    'deletes nothing from incomplete VOD lists (%s)', async flag => {
    tables.vodMovies = ['a', 'b'].map((id) => ({ stream_id: id, source_id: 'src', name: id }));
    tables.vodSeries = ['a', 'b'].map((id) => ({ series_id: id, source_id: 'src', name: id }));
    tables.vodCategories = ['movie', 'series'].flatMap((type) =>
      ['a', 'b'].map((id) => ({ category_id: `${type}-${id}`, source_id: 'src', name: id, type })));
    reply.items = ['a'];
    reply.categories = ['a'];
    native.extra = { [flag]: true };
    // One at a time: two mocked dynamic imports at once can give the second one the unmocked module
    expect(await syncVodMovies(source('xtream'))).toEqual({ count: 2, categoryCount: 2 });
    expect(await syncVodSeries(source('xtream'))).toEqual({ count: 2, categoryCount: 2 });
    expect(tables.vodMovies).toHaveLength(2);
    expect(tables.vodSeries).toHaveLength(2);
    expect(tables.vodCategories).toHaveLength(4);
  });
});

describe('Stalker replies, parsed by the real client', () => {
  /** Answers by `type/action`, as the portal sends them; undefined is a 404. */
  let answer: (key: string, params: URLSearchParams) => unknown;
  const portal: Record<string, unknown> = {
    'stb/handshake': { js: { token: 't' } },
    'itv/get_genres': { js: [{ id: '1', title: 'News' }, { id: '2', title: 'Sport' }] },
    'itv/get_all_channels': { js: { data: [{ id: '1', name: 'a', cmd: 'http://a', tv_genre_id: '1' }] } },
    'vod/get_categories': { js: [{ id: '1', title: 'Action' }] },
    'series/get_categories': { js: [{ id: '1', title: 'Crime' }] },
  };
  const answers = (over: Record<string, unknown>) => { answer = (key) => ({ ...portal, ...over })[key] ?? { js: {} }; };

  beforeEach(() => {
    (window as any).__TAURI__ = undefined;
    raw.replies = {};
    answers({});
    vi.stubGlobal('fetch', async (url: string) => {
      const params = new URL(url).searchParams;
      const data = answer(`${params.get('type')}/${params.get('action')}`, params);
      const text = typeof data === 'string' ? data : JSON.stringify(data);
      return { ok: data !== undefined, status: data === undefined ? 404 : 200, statusText: '', headers: new Headers(), text: async () => text, json: async () => data };
    });
    tables.channels = ['src_1', 'src_2'].map((id) => ({ stream_id: id, source_id: 'src', name: id, is_favorite: 1 }));
    tables.categories = ['src_1', 'src_2'].map((id) => ({ category_id: id, source_id: 'src', category_name: id, display_order: 0 }));
    tables.vodCategories = ['vod', 'series'].flatMap((kind) => ['1', '2'].map((id) => ({
      category_id: `src_${kind}_${id}`, source_id: 'src', name: id, type: kind === 'vod' ? 'movie' : 'series',
    })));
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each([true, false])('checks distinct IDs against Stalker totals (wrapped %s)', async wrapped => {
    const row = { id: '1', name: 'a', cmd: 'http://a', tv_genre_id: '1' };
    answers({ 'itv/get_all_channels': wrapped ? { js: { data: [row, { ...row, id: 1 }], total_items: 2 } }
      : { data: [row], total_items: 100 } });
    await syncSource(source('stalker'));
    expect(tables.channels).toHaveLength(2);
  });

  it('keeps playable channels when a command is missing', async () => {
    tables.channels[0].direct_url = 'http://works';
    answers({ 'itv/get_all_channels': { js: { data: [{ id: '1', name: 'broken' }] } } });
    await syncSource(source('stalker'));
    expect(tables.channels[0].direct_url).toBe('http://works');
    expect(tables.channels).toHaveLength(2);
  });

  it('refreshes lazy categories after titles are cached', async () => {
    tables.vodMovies = [{ source_id: 'src', stream_id: 'm' }];
    tables.vodSeries = [{ source_id: 'src', series_id: 's' }];
    for (let i = 0; i < 2; i++) {
      expect(await syncVodForSource(source('stalker'))).toMatchObject({
        movieCategoryCount: 1, seriesCategoryCount: 1, movieCount: 1, seriesCount: 1,
      });
      expect(tables.vodCategories).toHaveLength(2);
    }
  });

  it.each([false, true])('bounds adult pages and scopes uncertain removals (endless %s)', async endless => {
    let calls = 0;
    tables.channels[1].category_ids = ['src_1'];
    tables.channels.push({ stream_id: 'src_hidden', source_id: 'src', category_ids: ['src_9'] });
    answer = (key, params) => {
      if (key === 'itv/get_genres') return { js: [{ id: '1', title: 'News' },
        ...['9','8','7'].map(id => ({ id, title: 'Adult' }))] };
      if (key === 'itv/get_ordered_list') {
        calls++;
        return { js: { data: endless || params.get('p') === '1'
          ? [{ id: 'adult'+calls, name: 'adult', cmd: 'http://a', tv_genre_id: params.get('genre') }] : [] } };
      }
      return portal[key] ?? { js: {} };
    };
    await syncSource(source('stalker'));
    expect(calls).toBeLessThanOrEqual(24);
    expect(ids('channels','stream_id')).toContain('src_hidden');
    expect(ids('channels','stream_id')).not.toContain('src_2');
  });

  it('still removes what whole lists no longer have', async () => {
    expect((await syncSource(source('stalker'))).success).toBe(true);
    expect((await syncVodForSource(source('stalker'))).success).toBe(true);
    expect(ids('channels', 'stream_id')).toEqual(['src_1']);
    expect(ids('vodCategories', 'category_id')).toEqual(['src_series_1', 'src_vod_1']);
  });

  it.each([
    ['channels', 'itv/get_all_channels', { js: { error: 'x' } }],
    ['channels without IDs', 'itv/get_all_channels', { js: { data: [{ name: 'x' }] } }],
    ['categories', 'itv/get_genres', { js: { error: 'x' } }],
    ['an HTML page for the channels', 'itv/get_all_channels', '<html>'],
    ['an HTML page for the handshake', 'stb/handshake', '<html>'],
  ])('unreadable %s: keeps every row, the counts and the freshness', async (_name, key, bad) => {
    answers({ [key]: bad });
    const before = structuredClone(tables);
    const result = await syncSource(source('stalker'));
    expect(result.success).toBe(false);
    expect(tables).toEqual(before);
    expect(metaUpdates).toEqual([{ source_id: 'src', error: expect.any(String) }]);
  }, 20000);

  it('keeps every channel when only the adult requests return rows', async () => {
    answers({
      'itv/get_all_channels': { js: { data: [] } },
      'itv/get_genres': { js: [{ id: '9', title: 'Adult' }] },
      'itv/get_ordered_list': { js: { data: [{ id: '7', name: 'x', cmd: 'http://x' }], total_items: 1 } },
    });
    const before = structuredClone(tables);
    expect((await syncSource(source('stalker'))).success).toBe(false);
    expect(tables).toEqual(before);
  });

  it('mixed lists keep their valid rows and delete nothing', async () => {
    answers({
      'itv/get_all_channels': { js: { data: [{ id: '3', name: 'c', cmd: 'http://c' }, { name: 'x' }] } },
      'itv/get_genres': { js: [{ id: '3', title: 'New' }, { title: 'x' }] },
      'vod/get_categories': { js: [{ id: '3', title: 'New' }, { id: '' }] },
      'series/get_categories': { js: [{ id: '3', title: 'New' }, null] },
    });
    expect((await syncSource(source('stalker'))).success).toBe(true);
    expect((await syncVodForSource(source('stalker'))).success).toBe(true);
    expect(ids('channels', 'stream_id')).toEqual(['src_1', 'src_2', 'src_3']);
    expect(ids('categories', 'category_id')).toEqual(['src_1', 'src_2', 'src_3']);
    expect(tables.vodCategories).toHaveLength(6);
  });

  it.each([
    ['series', 'series/get_categories'],
    ['VOD', 'vod/get_categories'],
  ])('unreadable %s categories delete nothing', async (_name, key) => {
    answers({ [key]: { js: { error: 'x' } } });
    await syncVodForSource(source('stalker'));
    const type = key.startsWith('vod') ? 'vod' : 'series';
    expect(ids('vodCategories', 'category_id')).toEqual(expect.arrayContaining([`src_${type}_1`, `src_${type}_2`]));
  });

  describe('episodes', () => {
    const list = (rows: unknown[], total = rows.length) => ({ js: { data: rows, total_items: total, max_page_items: 14 } });
    const season = (id: string) => ({ id, is_season: true, season_number: id, name: `Season ${id}` });
    const sync = (pages: Record<string, unknown>) => {
      answer = (key, params) => {
        if (key === 'stb/handshake') return portal[key];
        if (!key.endsWith('/get_ordered_list')) return { js: {} };
        return pages[`${params.get('season_id')}:${params.get('p')}`];
      };
      return syncSeriesEpisodes(source('stalker'), 'src_series_5');
    };
    beforeEach(() => {
      tables.vodEpisodes = ['src_episode_a', 'src_episode_old'].map((id) => ({ id, series_id: 'src_series_5' }));
    });

    it('normalizes duplicate episode IDs before trusting totals', async () => {
      await sync({ '0:0': list([season('1')]), '1:0': list([{ id: 1 }, { id: '1' }]) });
      expect(ids('vodEpisodes', 'id')).toContain('src_episode_old');
    });

    it('removes what a whole reply no longer lists', async () => {
      await sync({ '0:0': list([season('1')]), '1:0': list([{ id: 'a' }]) });
      expect(ids('vodEpisodes', 'id')).toEqual(['src_episode_a']);
    });

    it('keeps the cached episodes when a short first page comes without a total', async () => {
      await sync({ '0:0': list([season('1')]), '1:0': { js: { data: [{ id: 'a' }], max_page_items: 14 } } });
      expect(ids('vodEpisodes', 'id')).toEqual(['src_episode_a', 'src_episode_old']);
    });

    it('keeps the cached episodes of a season whose request failed', async () => {
      await sync({ '0:0': list([season('1'), season('2')]), '1:0': list([{ id: 'a' }]) });
      expect(ids('vodEpisodes', 'id')).toEqual(['src_episode_a', 'src_episode_old']);
    }, 20000);

    it('keeps the cached episodes of a page whose request failed', async () => {
      const first = Array.from({ length: 14 }, (_, i) => ({ id: `n${i}` }));
      await sync({ '0:0': list([season('1')]), '1:0': list(first, 16) });
      expect(tables.vodEpisodes).toHaveLength(16);
    }, 20000);
  });
});
