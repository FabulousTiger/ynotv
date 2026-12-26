// Pre-filter query and tokens: a broad term must not crowd other teams out; ø/æ names must match.
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { DatabaseSync } from 'node:sqlite';

const sqlite = new DatabaseSync(':memory:');
vi.mock('../../../db', () => ({
  db: { query: async (sql: string, params: unknown[] = []) => sqlite.prepare(sql).all(...(params as any[])) },
}));

import { channelTokens, matchTeamsToChannels } from '../teamChannelMatcher';

const T = (id: string, name: string, shortName: string) => ({ id, name, shortName, leagueId: 'soccer-eng.1' }) as any;

beforeAll(() => {
    sqlite.exec('CREATE TABLE channels (stream_id TEXT PRIMARY KEY, name TEXT, alias TEXT, source_id TEXT, category_ids TEXT, enabled INTEGER)');
    sqlite.exec('CREATE TABLE categories (category_id TEXT PRIMARY KEY, source_id TEXT, category_name TEXT)');
    sqlite.exec(`INSERT INTO categories VALUES ('c1', 's1', 'UK| Arena EPL PPV'), ('c2', 's1', 'US| Vista NEWS')`);
    const ins = sqlite.prepare('INSERT INTO channels VALUES (?, ?, NULL, ?, ?, 1)');
    for (let i = 0; i < 6000; i++) ins.run(`n${i}`, `US: UNITED NEWS ${i}`, 's1', '["c2"]');
    ins.run('lfc', 'UK: EPL - LIVERPOOL', 's1', '["c1"]');
    ins.run('mutv', 'UK: MUTV', 's1', '["c1"]');
    ins.run('mufc', 'UK: EPL MAN UNITED', 's1', '["c1"]');
    ins.run('bodo1', 'NO: BODO GLIMT', 's1', '["c1"]');
    ins.run('bodo2', 'NO: BODØ/GLIMT', 's1', '["c1"]');
    ins.run('brondby', 'DK: BRONDBY IF', 's1', '["c1"]');
    ins.run('saopaulo', 'BR: SÃO PAULO TV', 's1', '["c1"]');
    ins.run('gremio', 'BR: GRÊMIO TV', 's1', '["c1"]');
    (globalThis as any).window = (globalThis as any).window || {};
    (globalThis as any).window.storage = { getSources: async () => ({ data: [{ id: 's1', enabled: true }] }) };
});

describe('team channel pre-filter cap', () => {
  it('still finds a team whose channel sits after the cap of a broad term', async () => {
    const res = await matchTeamsToChannels('soccer-eng.1', [T('360', 'Manchester United', 'Man United'), T('364', 'Liverpool', 'Liverpool')]);
    const lfc = res.suggestions.find((s) => s.team.id === '364')!;
    expect(lfc.candidates.map((c) => c.channel.name)).toEqual(['UK: EPL - LIVERPOOL']);
  });

  it('finds the club whose own broad word fills the cap (5,000 UNITED NEWS before MUTV)', async () => {
    const names = (teams: any[]) => matchTeamsToChannels('soccer-eng.1', teams)
      .then((res) => res.suggestions.find((s) => s.team.id === '360')!.candidates.map((c) => c.channel.name));
    const manUtd = T('360', 'Manchester United', 'Man United');
    for (const teams of [[manUtd], [manUtd, T('364', 'Liverpool', 'Liverpool')]]) {
      expect(await names(teams)).toEqual(expect.arrayContaining(['UK: MUTV', 'UK: EPL MAN UNITED']));
    }
  });

  it('lets the UI run between scoring batches', async () => {
    let done = false;
    let doneWhenTimerFired: boolean | undefined;
    setTimeout(() => { doneWhenTimerFired = done; }, 0);
    await matchTeamsToChannels('soccer-eng.1', [T('360', 'Manchester United', 'Man United'), T('364', 'Liverpool', 'Liverpool')]);
    done = true;
    expect(doneWhenTimerFired).toBe(false);
  });
});

describe('ø and æ in team names', () => {
  it('folds ø and æ like other accents', () => {
    expect(channelTokens('Bodø/Glimt')).toEqual(['bodo', 'glimt']);
    expect(channelTokens('Brøndby IF')).toEqual(['brondby', 'if']);
    expect(channelTokens('Næstved')).toEqual(['naestved']);
  });

  it('links Bodø/Glimt and Brøndby to channels written with or without ø', async () => {
    const res = await matchTeamsToChannels('soccer-nor.1', [T('b1', 'Bodø/Glimt', 'Bodø/Glimt'), T('b2', 'Brøndby IF', 'Brøndby')]);
    const names = (id: string) => res.suggestions.find((s) => s.team.id === id)!.candidates.map((c) => c.channel.name).sort();
    expect(names('b1')).toEqual(['NO: BODO GLIMT', 'NO: BODØ/GLIMT']);
    expect(names('b2')).toEqual(['DK: BRONDBY IF']);
  });

  it('finds upper-case accented channels (SÃO PAULO TV, GRÊMIO TV), alone and with the league', async () => {
    const sp = T('sp', 'São Paulo', 'São Paulo');
    const gr = T('gr', 'Grêmio', 'Grêmio');
    const names = (res: any, id: string) => res.suggestions.find((s: any) => s.team.id === id)!.candidates.map((c: any) => c.channel.name);
    for (const teams of [[sp], [gr], [sp, gr]]) {
      const res = await matchTeamsToChannels('soccer-bra.1', teams, { matchMode: 'full' } as any);
      if (teams.includes(sp)) expect(names(res, 'sp')).toContain('BR: SÃO PAULO TV');
      if (teams.includes(gr)) expect(names(res, 'gr')).toContain('BR: GRÊMIO TV');
    }
  });
});
