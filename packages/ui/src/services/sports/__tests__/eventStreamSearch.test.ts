// Runs the fixture search SQL against a real SQLite (node:sqlite) with the app's table
// shapes, to check timeshift, title overrides and tombstones end to end.
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const sqlite = new DatabaseSync(':memory:');
vi.mock('../../../db', () => ({
  db: {
    query: async (sql: string, params: unknown[] = []) => sqlite.prepare(sql).all(...(params as any[])),
    prefs: { get: async () => undefined },
  },
}));

import type { SportsEvent } from '@ynotv/core';
import { channelLanguages, rankEventStreams, resetBroadcasterTables, listingCountries, searchListingCountries, withEspnUsListing } from '../eventStreamSearch';
import { mergeBroadcasterTables } from '../broadcasters';
import { clearFootballGuideCache } from '../footballGuide';
import { buildMatchPanelRows } from '../matchPanel';

beforeAll(() => {
  sqlite.exec(`
    CREATE TABLE channels (stream_id TEXT PRIMARY KEY, name TEXT, alias TEXT, source_id TEXT, category_ids TEXT, enabled INTEGER);
    CREATE TABLE programs (id TEXT PRIMARY KEY, stream_id TEXT, title TEXT, subtitle TEXT, description TEXT, start TEXT, end TEXT, source_id TEXT);
    CREATE TABLE sourcesMeta (source_id TEXT PRIMARY KEY, epg_timeshift_hours REAL, last_synced TEXT);
    CREATE TABLE epg_channel_overrides (stream_id TEXT PRIMARY KEY, timeshift_hours REAL);
    CREATE TABLE epg_program_overrides (id TEXT PRIMARY KEY, stream_id TEXT, title TEXT, subtitle TEXT, description TEXT, start TEXT, end TEXT, is_deleted INTEGER DEFAULT 0, is_custom INTEGER DEFAULT 0);
    CREATE TABLE categories (category_id TEXT PRIMARY KEY, source_id TEXT, category_name TEXT);
    INSERT INTO categories VALUES ('10', 'no1', 'NORWAY | Stadium'), ('20', 'uk1', 'UK | Matchday');
    INSERT INTO sourcesMeta (source_id, epg_timeshift_hours) VALUES ('no1', 1), ('uk1', 0);
    INSERT INTO channels VALUES
      ('A', 'NO| V SPORT PREMIER LEAGUE FHD', NULL, 'no1', '["10"]', 1),
      ('B', 'UK: Sky Sports Premier League HD', NULL, 'uk1', '["20"]', 1),
      ('C', 'UK: Channel 9', NULL, 'uk1', '["20"]', 1),
      ('D', 'UK: Old Feed', NULL, 'uk1', '["20"]', 1),
      ('E', 'NO| V Sport Golf', NULL, 'no1', '["10"]', 1),
      ('F', 'NO| V SPORT PREMIER LEAGUE 2', NULL, 'no1', '["10"]', 0);
    INSERT INTO epg_channel_overrides VALUES ('B', 2);
    INSERT INTO programs VALUES
      ('pA', 'A', 'Lørdagsfotball', '', '', '2026-12-26T16:00:00Z', '2026-12-26T18:45:00Z', 'no1'),
      ('pB', 'B', 'Live PL: Hull v Liverpool', '', '', '2026-12-26T15:00:00Z', '2026-12-26T17:45:00Z', 'uk1'),
      ('pC', 'C', 'Gardening', '', '', '2026-12-26T17:00:00Z', '2026-12-26T19:45:00Z', 'uk1'),
      ('pD', 'D', 'Hull v Liverpool', '', '', '2026-12-26T17:00:00Z', '2026-12-26T19:45:00Z', 'uk1'),
      ('pE', 'E', 'Golf', '', '', '2026-12-26T16:00:00Z', '2026-12-26T20:45:00Z', 'no1');
    INSERT INTO epg_program_overrides (id, stream_id, title, is_deleted, is_custom) VALUES
      ('pC', 'C', 'Hull City v Liverpool LIVE', 0, 0),
      ('pD', 'D', NULL, 1, 0);
  `);
  resetBroadcasterTables();
});

const event = {
  id: '401878733',
  title: 'Liverpool at Hull City',
  homeTeam: { id: '306', name: 'Hull City' },
  awayTeam: { id: '364', name: 'Liverpool' },
  league: { id: 'soccer-eng.1', name: 'Premier League', sport: 'soccer' },
  startTime: new Date('2026-12-26T17:30:00Z'),
  status: 'scheduled',
  channels: [],
} as unknown as SportsEvent;

describe('rankEventStreams on SQLite', () => {
  it('applies timeshift, title overrides and tombstones and puts the listed channel first', async () => {
    const scope = { sourceIds: ['no1', 'uk1'], categoryIds: ['10', '20'] };
    const ranked = await rankEventStreams(event, [], scope, 10, [{ country: 'no', broadcasters: ['Viaplay NO', 'V sport Premier League NO'] }]);
    const rows = ranked.map((c) => `${c.stream_id} ${c.matchReason}`);
    expect(rows[0]).toBe('A TV NO: V sport Premier League');
    // B's programme only covers kick-off after its +2 h channel timeshift.
    expect(rows).toContain('B EPG: Live PL: Hull v Liverpool');
    // C only matches through the user's title override.
    expect(rows).toContain('C EPG: Hull City v Liverpool LIVE');
    // D's programme is deleted in the editor; E shows golf; F is a disabled channel.
    expect(rows.some((r) => r.startsWith('D ') || r.startsWith('E ') || r.startsWith('F '))).toBe(false);
  });

  it('finds the listed channel behind hundreds of LIKE lookalikes ("TV SPORT n" matches %v_sport%)', async () => {
    const ins = sqlite.prepare(`INSERT INTO channels VALUES (?, ?, NULL, 'no1', '["10"]', 1)`);
    for (let i = 0; i < 700; i++) ins.run(`T${i}`, `XX: TV SPORT ${i}`);
    ins.run('PL1', 'NO: V SPORT PREMIER LEAGUE 1 [ᴿᴬᵂ]');
    const scope = { sourceIds: ['no1', 'uk1'], categoryIds: ['10', '20'] };
    const everton = { ...event, id: 'ev2', homeTeam: { id: '1', name: 'Everton' }, awayTeam: { id: '2', name: 'Sunderland' } } as unknown as SportsEvent;
    const ranked = await rankEventStreams(everton, [], scope, 5, [{ country: 'no', broadcasters: ['V sport Premier League 1 NO'] }]);
    expect(ranked[0]?.stream_id).toBe('PL1');
    expect(ranked.some((c) => c.stream_id.startsWith('T'))).toBe(false);
    sqlite.exec(`DELETE FROM channels WHERE stream_id LIKE 'T%' OR stream_id = 'PL1'`);
  });

  it('keeps the Norwegian rights channel behind more US lookalikes than the pre-select cap', async () => {
    const ins = sqlite.prepare(`INSERT INTO channels VALUES (?, ?, NULL, 'uk1', '["20"]', 1)`);
    sqlite.exec('BEGIN');
    for (let i = 0; i < 8100; i++) ins.run(`N${i}`, `US: NBC ${i} LOCAL`);
    sqlite.exec('COMMIT');
    sqlite.prepare(`INSERT INTO channels VALUES ('VPL', 'NO: V SPORT PREMIER LEAGUE 1', NULL, 'no1', '["10"]', 1)`).run();
    try {
      const ranked = await rankEventStreams(event, [], { sourceIds: ['no1', 'uk1'], categoryIds: ['10', '20'] }, 15, []);
      expect(ranked.find((c) => c.stream_id === 'VPL')?.matchReason).toBe('Rights NO: Viaplay');
    } finally {
      sqlite.exec(`DELETE FROM channels WHERE stream_id LIKE 'N%' OR stream_id = 'VPL'`);
    }
  });

  it('keeps the matching channel when one unrelated channel has a large timeshift', async () => {
    // A 6 h shift on one channel used to widen every channel's window, and the 6000-row cap cut the match off.
    const kickoff = event.startTime.getTime();
    const insCh = sqlite.prepare(`INSERT INTO channels VALUES (?, ?, NULL, 'no1', '["10"]', 1)`);
    const insP = sqlite.prepare(`INSERT INTO programs VALUES (?, ?, 'Studio', '', '', ?, ?, 'no1')`);
    sqlite.exec('BEGIN');
    for (let c = 0; c < 500; c++) {
      const id = `S${String(c).padStart(4, '0')}`;
      insCh.run(id, `NO: V SPORT EVENT CH ${c}`);
      for (let h = -30; h < 30; h++) {
        const s = kickoff + h * 3600_000;
        insP.run(`${id}_${h}`, id, new Date(s).toISOString(), new Date(s + 3600_000).toISOString());
      }
    }
    insCh.run('zz_match', 'NO: V SPORT PREMIER LEAGUE 9');
    sqlite.prepare(`INSERT INTO programs VALUES ('m1', 'zz_match', 'Premier League: Hull City - Liverpool', '', '', ?, ?, 'no1')`)
      .run(new Date(kickoff - 15 * 60_000 - 3600_000).toISOString(), new Date(kickoff + 120 * 60_000 - 3600_000).toISOString());
    sqlite.exec(`INSERT INTO epg_channel_overrides VALUES ('unrelated', 6); COMMIT`);
    try {
      const ranked = await rankEventStreams(event, [], { sourceIds: ['no1'], categoryIds: ['10'] }, 15, []);
      expect(ranked[0]?.stream_id).toBe('zz_match');
      expect(ranked[0]?.matchReason).toBe('EPG: Premier League: Hull City - Liverpool');
    } finally {
      sqlite.exec(`DELETE FROM programs WHERE stream_id LIKE 'S%' OR stream_id = 'zz_match';
        DELETE FROM channels WHERE stream_id LIKE 'S%' OR stream_id = 'zz_match';
        DELETE FROM epg_channel_overrides WHERE stream_id = 'unrelated'`);
    }
  });

  it('reads the English-speaking listings for the search only, and ESPN stands in for a missing US listing', async () => {
    const tables = mergeBroadcasterTables(null);
    expect(listingCountries(event, tables)).toEqual(['no', 'se', 'dk', 'gb']);
    expect(searchListingCountries(event, tables)).toEqual(['no', 'se', 'dk', 'gb', 'us', 'ca', 'au', 'nz', 'ie', 'za']);
    expect(searchListingCountries(event, mergeBroadcasterTables({ englishCountries: [] }))).toEqual(['no', 'se', 'dk', 'gb']);
    // ESPN's 26 Dec names for Leeds at Aston Villa.
    const villa = { ...event, channels: [{ name: 'Universo', country: 'national' }, { name: 'USA Net', country: 'national' }] } as unknown as SportsEvent;
    expect(withEspnUsListing([], villa, tables)).toEqual([{ country: 'us', broadcasters: ['Universo', 'USA Network'] }]);
    const fromFotmob = [{ country: 'us', broadcasters: ['USA Network', 'Universo'] }];
    expect(withEspnUsListing(fromFotmob, villa, tables)).toBe(fromFotmob);
    expect(withEspnUsListing([], event, tables)).toEqual([]);
  });

  it('reads the language of plain search results from name and category (probe ranking)', async () => {
    const rows = [
      { stream_id: 'A', name: 'NO| V SPORT PREMIER LEAGUE FHD', source_id: 'no1', category_ids: '["10"]' },
      { stream_id: 'B', name: 'UK: Sky Sports Premier League HD', source_id: 'uk1', category_ids: '["20"]' },
      { stream_id: 'Z', name: 'Nothing known', source_id: 'zz', category_ids: '[]' },
    ] as any[];
    const langs = await channelLanguages(rows);
    expect(langs.get('A')).toEqual({ language: 'no', region: 'no' });
    expect(langs.get('B')).toEqual({ language: 'en', region: 'gb' });
    expect(langs.get('Z')?.language).toBeUndefined();
  });

  it('tags a channel without a country from the copies of its station elsewhere in the loaded list', async () => {
    sqlite.exec(`ALTER TABLE channels ADD COLUMN epg_channel_id TEXT;
      INSERT INTO categories VALUES ('40', 'no1', '4K| UHD 3840P');
      INSERT INTO channels VALUES ('U1', 'V SPORT GOLF UHD', NULL, 'no1', '["40"]', 1, NULL)`);
    try {
      const shown = [{ stream_id: 'U1', name: 'V SPORT GOLF UHD', source_id: 'no1', category_ids: '["40"]' }] as any[];
      expect((await channelLanguages(shown)).get('U1')).toEqual({ language: 'no', region: 'no' });
    } finally {
      sqlite.exec(`DELETE FROM channels WHERE stream_id = 'U1'; DELETE FROM categories WHERE category_id = '40';
        ALTER TABLE channels DROP COLUMN epg_channel_id`);
    }
  });

  it('falls back to the plain results when the database fails', async () => {
    const legacy = [{ stream_id: 'X', name: 'X' } as any];
    const ranked = await rankEventStreams(event, legacy, { sourceIds: [], categoryIds: [] }, 5, []);
    expect(ranked.map((c) => c.stream_id)).toEqual(['X']);
  });
});

describe('rankEventStreams with the football guide', () => {
  const FIX = join(__dirname, 'fixtures');
  const fixtureFetcher = async (url: string): Promise<string | null> => {
    const virgin = /segments\/(\d{10})0000$/.exec(url);
    const allente = /allente\.(no|se|dk)\/api\/epg\/refetch-epg-data\?Start=(\d{4}-\d\d-\d\d)$/.exec(url);
    const file = virgin ? `virgin-${virgin[1]}.json` : allente ? `allente-${allente[1]}-${allente[2]}.json` : '';
    return file && existsSync(join(FIX, file)) ? readFileSync(join(FIX, file), 'utf-8') : null;
  };
  const scope = { sourceIds: ['uk1'], categoryIds: ['20'] };
  const now = Date.parse('2026-12-24T02:00:00Z');

  beforeAll(() => {
    // Added here, after the tests above, which insert rows without the column.
    sqlite.exec(`ALTER TABLE channels ADD COLUMN epg_channel_id TEXT;
      INSERT INTO channels VALUES ('ME', 'UK: SKY SPORTS MAIN EVENT [ᴿᴬᵂ]', NULL, 'uk1', '["20"]', 1, 'SkySportsMainEvent.uk');
      INSERT INTO channels VALUES ('GEN', 'UK: TNT SPORTS 1', NULL, 'uk1', '["20"]', 1, NULL);
      INSERT INTO programs VALUES ('pME', 'ME', 'Sky Sports Main Event', '', '', '2026-12-26T12:00:00Z', '2026-12-26T23:00:00Z', 'uk1');`);
  });
  beforeEach(() => clearFootballGuideCache());

  it('a live guide airing counts like an EPG hit with its own reason, even when the provider EPG is generic', async () => {
    const hull = { ...event, homeTeam: { id: '306', name: 'Hull City', shortName: 'Hull' } } as unknown as SportsEvent;
    const ranked = await rankEventStreams(hull, [], scope, 10, [], { guide: { fetcher: fixtureFetcher, now } });
    const me = ranked.find((c) => c.stream_id === 'ME');
    expect(me?.evidence).toBe('epg');
    expect(me?.matchReason).toMatch(/^Guide: Live: Saturday Night Football/);
    expect(buildMatchPanelRows([], ranked)[0]).toMatchObject({ group: 'showing', rank: 1 });
  });

  it('a guide airing that is not live never counts', async () => {
    // Virgin marks Ipswich v Brentford as not live.
    const ipswich = {
      ...event, homeTeam: { id: '1', name: 'Ipswich Town', shortName: 'Ipswich' }, awayTeam: { id: '2', name: 'Brentford' },
      startTime: new Date('2026-12-26T15:00:00Z'),
    } as unknown as SportsEvent;
    const ranked = await rankEventStreams(ipswich, [], scope, 10, [], { guide: { fetcher: fixtureFetcher, now } });
    expect(ranked.some((c) => c.matchReason?.startsWith('Guide'))).toBe(false);
  });

  it('a slow guide does not hold the results back', async () => {
    const t0 = Date.now();
    const legacy = [{ stream_id: 'GEN', name: 'UK: TNT SPORTS 1', source_id: 'uk1', category_ids: '["20"]' } as any];
    const report: { guideMissed?: boolean } = {};
    const ranked = await rankEventStreams(event, legacy, scope, 10, [], { guide: { fetcher: () => new Promise(() => {}), now }, guideWaitMs: 50, report });
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(ranked.some((c) => c.matchReason?.startsWith('Guide'))).toBe(false);
    // Review 2026-12-24: the caller must know, or the guide-less result is cached for hours.
    expect(report.guideMissed).toBe(true);
  });

  it('does not report a missed guide when the guide answered', async () => {
    const report: { guideMissed?: boolean } = {};
    await rankEventStreams(event, [], scope, 10, [], { guide: { fetcher: fixtureFetcher, now }, report });
    expect(report.guideMissed).toBeUndefined();
  });
});
