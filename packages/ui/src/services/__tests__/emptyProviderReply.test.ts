// A successful but empty provider reply (outage, login page, `[]`) must never delete rows:
// favourites, aliases and order live on the channel and category rows.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { tables, fakeDb, reply, raw, metaUpdates, invokeMock, clientErrors } = vi.hoisted(() => {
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

  /** What the provider answers, whichever client asks. */
  const reply: { items: string[]; categories: string[] } = { items: [], categories: [] };
  /** Raw answers per API action: when set, the real Xtream client parses them. */
  const raw: { replies: Record<string, unknown> | null } = { replies: null };
  /** Base URLs that cannot be reached at all. */
  const clientErrors = new Set<string>();
  const metaUpdates: Row[] = [];
  const result = { inserted: 0, updated: 0 };
  const invokeMock = async (cmd: string, args: any): Promise<any> => {
    switch (cmd) {
      case 'sync_m3u_source':
      case 'sync_xtream_source':
        if (clientErrors.has(args.url ?? args.baseUrl)) throw 'unreachable';
        put('channels', reply.items.map((id) => ({ stream_id: id, source_id: 'src', name: id })));
        put('categories', reply.categories.map((id) => ({ category_id: id, source_id: 'src', category_name: id })));
        return { parsed_channel_ids: [...reply.items], parsed_category_ids: [...reply.categories] };
      case 'sync_xtream_vod_movies':
      case 'sync_xtream_vod_series': {
        const movies = cmd.endsWith('movies');
        put(movies ? 'vodMovies' : 'vodSeries',
          reply.items.map((id) => ({ [movies ? 'stream_id' : 'series_id']: id, source_id: 'src', name: id })));
        const type = movies ? 'movie' : 'series';
        const ids = reply.categories.map((id) => `${type}-${id}`);
        put('vodCategories', ids.map((id) => ({ category_id: id, source_id: 'src', name: id, type })));
        return { parsed_content_ids: [...reply.items], parsed_category_ids: ids, content: result, categories: result };
      }
      case 'bulk_upsert_channels': put('channels', args.channels); return result;
      case 'bulk_upsert_categories': put('categories', args.categories); return result;
      case 'bulk_upsert_movies': put('vodMovies', args.movies); return result;
      case 'bulk_upsert_series': put('vodSeries', args.series); return result;
      case 'bulk_delete_channels': await fakeDb.channels.bulkDelete(args.streamIds); return args.streamIds.length;
      case 'bulk_delete_categories': await fakeDb.categories.bulkDelete(args.categoryIds); return args.categoryIds.length;
      case 'update_source_meta': metaUpdates.push(args.meta); return undefined;
      default: return [];
    }
  };
  return { tables, fakeDb, reply, raw, metaUpdates, invokeMock, clientErrors };
});

vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));
vi.mock('../../db', () => ({ db: fakeDb, restoreUserCustomizations: async () => {} }));
vi.mock('@ynotv/local-adapter', async () => {
  // By path, so this checkout's client is tested even when node_modules is linked from another one.
  const actual = await import('../../../../local-adapter/src/xtream-client');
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
    fetchAndParseM3U: async () => ({ channels: channels(), categories: categories() }),
    XtreamClient: class {
      constructor(config: any, sourceId: string) {
        return raw.replies ? new actual.XtreamClient(config, sourceId) : new Client(config);
      }
    },
    StalkerClient: class extends Client {},
  };
});

import { syncSeriesEpisodes, syncSource, syncVodForSource } from '../../db/sync';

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
    expect(ids('channels', 'stream_id')).toEqual(['ch1', 'ch3', 'other']);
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
