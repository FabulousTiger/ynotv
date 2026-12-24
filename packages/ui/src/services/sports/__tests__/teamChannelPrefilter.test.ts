// The league-wide pre-filter query has a row cap; a broad term must not crowd other teams out.
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { DatabaseSync } from 'node:sqlite';

const sqlite = new DatabaseSync(':memory:');
vi.mock('../../../db', () => ({
  db: { query: async (sql: string, params: unknown[] = []) => sqlite.prepare(sql).all(...(params as any[])) },
}));

import { matchTeamsToChannels } from '../teamChannelMatcher';

const T = (id: string, name: string, shortName: string) => ({ id, name, shortName, leagueId: 'soccer-eng.1' }) as any;

describe('team channel pre-filter cap', () => {
  beforeAll(() => {
    sqlite.exec('CREATE TABLE channels (stream_id TEXT PRIMARY KEY, name TEXT, alias TEXT, source_id TEXT, category_ids TEXT, enabled INTEGER)');
    sqlite.exec('CREATE TABLE categories (category_id TEXT PRIMARY KEY, source_id TEXT, category_name TEXT)');
    sqlite.exec(`INSERT INTO categories VALUES ('c1', 's1', 'UK| EPL PREMIER LEAGUE PPV'), ('c2', 's1', 'US| NEWS')`);
    const ins = sqlite.prepare('INSERT INTO channels VALUES (?, ?, NULL, ?, ?, 1)');
    for (let i = 0; i < 6000; i++) ins.run(`n${i}`, `US: UNITED NEWS ${i}`, 's1', '["c2"]');
    ins.run('lfc', 'UK: EPL LIVERPOOL', 's1', '["c1"]');
    (globalThis as any).window = (globalThis as any).window || {};
    (globalThis as any).window.storage = { getSources: async () => ({ data: [{ id: 's1', enabled: true }] }) };
  });

  it('still finds a team whose channel sits after the cap of a broad term', async () => {
    const res = await matchTeamsToChannels('soccer-eng.1', [T('360', 'Manchester United', 'Man United'), T('364', 'Liverpool', 'Liverpool')]);
    const lfc = res.suggestions.find((s) => s.team.id === '364')!;
    expect(lfc.candidates.map((c) => c.channel.name)).toEqual(['UK: EPL LIVERPOOL']);
  });
});
