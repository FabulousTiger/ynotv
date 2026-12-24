// The station -> country index must follow channel and category changes, not only the channel count.
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { DatabaseSync } from 'node:sqlite';

const sqlite = new DatabaseSync(':memory:');
vi.mock('../../../db', () => ({
  db: {
    query: async (sql: string, params: unknown[] = []) => sqlite.prepare(sql).all(...(params as any[])),
    prefs: { get: async () => undefined },
  },
}));

import { stationCountries } from '../eventStreamSearch';
import { dbEvents } from '../../../db/sqlite-adapter';

beforeAll(() => {
  sqlite.exec(`
    CREATE TABLE channels (stream_id TEXT PRIMARY KEY, name TEXT, alias TEXT, source_id TEXT, category_ids TEXT, epg_channel_id TEXT, enabled INTEGER);
    CREATE TABLE categories (category_id TEXT PRIMARY KEY, source_id TEXT, category_name TEXT);
    CREATE TABLE sourcesMeta (source_id TEXT PRIMARY KEY, last_synced TEXT);
    INSERT INTO sourcesMeta VALUES ('s1', '2026-12-24T10:00:00Z');
    INSERT INTO categories VALUES ('1', 's1', 'SPORT'), ('2', 's1', 'SE| SWEDEN');
    INSERT INTO channels VALUES
      ('a', 'SE: V SPORT 1', NULL, 's1', '["1"]', NULL, 1),
      ('b', 'V SPORT 1 FHD', NULL, 's1', '["1"]', NULL, 1),
      ('c', 'ZEBRA 9', NULL, 's1', '["2"]', NULL, 1);
  `);
});

describe('station country index cache', () => {
  it('is rebuilt after a sync renames a channel without changing the count', async () => {
    expect((await stationCountries(['s1'])).get('v sport 1')).toBe('se');
    sqlite.exec(`UPDATE channels SET name = 'NO: V SPORT 1' WHERE stream_id = 'a'`);
    sqlite.exec(`UPDATE sourcesMeta SET last_synced = '2026-12-24T11:00:00Z'`);
    expect((await stationCountries(['s1'])).get('v sport 1')).toBe('no');
  });

  it('is rebuilt when a category is renamed', async () => {
    expect((await stationCountries(['s1'])).get('zebra 9')).toBe('se');
    sqlite.exec(`UPDATE categories SET category_name = 'DK| DENMARK' WHERE category_id = '2'`);
    expect((await stationCountries(['s1'])).get('zebra 9')).toBe('dk');
  });

  it('is rebuilt when an older source syncs to a time still before the newest source', async () => {
    sqlite.exec(`
      INSERT INTO sourcesMeta VALUES ('s0', '2026-12-20T10:00:00Z');
      INSERT INTO channels VALUES ('d', 'FI: YLE 9', NULL, 's0', '[]', NULL, 1);
    `);
    expect((await stationCountries(['s0', 's1'])).get('yle 9')).toBe('fi');
    sqlite.exec(`UPDATE channels SET name = 'SE: YLE 9' WHERE stream_id = 'd'`);
    sqlite.exec(`UPDATE sourcesMeta SET last_synced = '2026-12-21T10:00:00Z' WHERE source_id = 's0'`);
    expect((await stationCountries(['s0', 's1'])).get('yle 9')).toBe('se');
  });

  it('is rebuilt after an app channel write even when the sync time was not saved', async () => {
    expect((await stationCountries(['s1'])).get('v sport 1')).toBe('no');
    sqlite.exec(`UPDATE channels SET name = 'DK: V SPORT 1' WHERE stream_id = 'a'`);
    dbEvents.notify('channels', 'update');
    expect((await stationCountries(['s1'])).get('v sport 1')).toBe('dk');
  });
});
