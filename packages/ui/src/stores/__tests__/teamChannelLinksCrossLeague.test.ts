import { describe, it, expect, vi, beforeEach } from 'vitest';

// Map-backed fake of the team_channel_links table, seeded with rows saved before cross-competition merging.
const table = new Map<string, any>();
const hooks: { afterRead?: () => void } = {};
vi.mock('../../db', () => ({
  db: {
    teamChannelLinks: {
      toArray: async () => {
        const rows = [...table.values()].map((r) => ({ ...r }));
        const after = hooks.afterRead;
        hooks.afterRead = undefined;
        after?.();
        return rows;
      },
      bulkPut: async (rows: any[]) => { for (const r of rows) table.set(r.id, { ...r }); },
      put: async (r: any) => { table.set(r.id, { ...r }); },
      delete: async (id: string) => { table.delete(id); },
    },
  },
  // Same effect as the two SQL statements: move only a row that still exists, never over a canonical one.
  migrateLegacyTeamLink: async (legacyId: string, canonicalId: string) => {
    const r = table.get(legacyId);
    if (r && !table.has(canonicalId)) table.set(canonicalId, { ...r, id: canonicalId });
    table.delete(legacyId);
  },
}));
vi.mock('../../services/sports', () => ({ getLeagueTeams: vi.fn() }));
vi.mock('../../services/sports/teamChannelMatcher', () => ({ matchTeamsToChannels: vi.fn(), AUTO_LINK_MIN_SCORE: 0.95 }));

import { useTeamChannelLinksStore, getTeamLinks, rosterForUnlinkAll } from '../teamChannelLinksStore';

const PL = 'soccer-eng.1';
const CL = 'soccer-uefa.champions';

const row = (league: string, team: string, stream: string, priority: number, updated: number) => ({
  id: `${league}:${team}:${stream}`, league_id: league, team_id: team, stream_id: stream,
  channel_name: `ch-${stream}`, priority, auto: 0, confidence: 1, updated_at: updated,
});

const settle = () => new Promise((r) => setTimeout(r, 10));
const state = () => useTeamChannelLinksStore.getState();
const view = (league: string, team = '364') => getTeamLinks(state().links, league, team).map((l) => l.stream_id);

async function restart() {
  useTeamChannelLinksStore.setState({ links: [], teamIndex: new Map(), loaded: false, loading: false });
  await state().ensureLoaded();
  await settle();
}

let seeded = new Map<string, number>();
const snapshot = () => JSON.stringify([...table.entries()].sort());

beforeEach(async () => {
  table.clear();
  // Liverpool: PL primary A (newer), backup B; CL primary C (older), backup B.
  for (const r of [
    row(PL, '364', 'A', 0, 2000),
    row(PL, '364', 'B', 1, 2000),
    row(CL, '364', 'C', 0, 1000),
    row(CL, '364', 'B', 1, 1000),
    { ...row('soccer-esp.1', '83', 'L', 0, 500), id: 'soccer-esp.1:83' },
    row('nba', '364', 'N', 0, 100),
    row(CL, '86', 'R', 0, 100),
    row(PL, '359', 'S', 0, 100),
  ]) table.set(r.id, r);
  seeded = new Map([...table.values()].map((r) => [r.id, r.priority]));
  await restart();
});

describe('saved order per competition', () => {
  it('load does not rewrite saved priorities and each competition keeps its own primary', async () => {
    for (const [id, pri] of seeded) if (id !== 'soccer-esp.1:83') expect(table.get(id)?.priority).toBe(pri);
    expect(view(PL)).toEqual(['A', 'B', 'C']);
    expect(view(CL)).toEqual(['C', 'B', 'A']);
    expect(getTeamLinks(state().links, PL, '364').map((l) => l.priority)).toEqual([0, 1, 2]);
    expect(view('nba')).toEqual(['N']);
    expect(table.has('soccer-esp.1:83:L')).toBe(true);
  });

  it('the indexed hook view matches getTeamLinks for own and borrowed competitions', () => {
    const { teamIndex } = state();
    expect(teamIndex.get(`${PL}:364`)!.map((l) => l.stream_id)).toEqual(['A', 'B', 'C']);
    expect(teamIndex.get(`${CL}:364`)!.map((l) => l.stream_id)).toEqual(['C', 'B', 'A']);
    expect(teamIndex.get('soccer:364')!.map((l) => l.stream_id)).toEqual(view('soccer-eng.fa'));
  });

  it('a reorder on the PL card survives a restart and leaves the CL order alone', async () => {
    await state().reorderTeamLinks(PL, '364', ['C', 'A', 'B']);
    await restart();
    expect(view(PL)).toEqual(['C', 'A', 'B']);
    expect(view(CL)).toEqual(['C', 'B', 'A']);
  });

  it('setting a primary on CL does not change the PL primary', async () => {
    await state().setPrimaryChannel(CL, '364', 'A');
    await restart();
    expect(view(CL)[0]).toBe('A');
    expect(view(PL)[0]).toBe('A');
    await state().setPrimaryChannel(CL, '364', 'B');
    await restart();
    expect(view(CL)[0]).toBe('B');
    expect(view(PL)).toEqual(['A', 'B', 'C']);
  });

  it('a slot link on PL lands first on PL after a restart', async () => {
    await state().linkTeamAtSlot({ league_id: PL, team_id: '364', stream_id: 'E', channel_name: 'E' }, 0);
    await restart();
    expect(view(PL)).toEqual(['E', 'A', 'B', 'C']);
  });
});

describe('unlink removes every saved copy', () => {
  it('unlinking a stream on PL removes it everywhere, also after a restart', async () => {
    await state().unlinkTeamChannel(PL, '364', 'B');
    await restart();
    expect(view(PL)).toEqual(['A', 'C']);
    expect(view(CL)).toEqual(['C', 'A']);
  });

  it('unlinking on the CL page after an edit there keeps the stream gone after a restart', async () => {
    await state().linkTeam({ league_id: CL, team_id: '364', stream_id: 'D', channel_name: 'D' });
    await state().unlinkTeamChannel(CL, '364', 'B');
    await restart();
    expect(view(PL)).not.toContain('B');
    expect(view(CL)).not.toContain('B');
  });

  it('unlinking a team after an edit leaves nothing behind', async () => {
    await state().setPrimaryChannel(CL, '364', 'A');
    await state().unlinkTeam(CL, '364');
    await restart();
    expect(view(PL)).toEqual([]);
    expect(view('nba')).toEqual(['N']);
  });

  it('unlink deletes a copy the in-memory list no longer holds', async () => {
    table.set(`soccer-eng.fa:364:B`, row('soccer-eng.fa', '364', 'B', 0, 3000));
    await state().unlinkTeamChannel(PL, '364', 'B');
    await restart();
    expect(view('soccer-eng.fa')).not.toContain('B');
  });
});

describe('unlink all in league', () => {
  it('clears what the league page shows and keeps teams the page does not show', async () => {
    const before = snapshot();
    await state().unlinkLeague(CL, ['364']);
    await restart();
    expect(view(CL)).toEqual([]);
    expect(view(CL, '86')).toEqual([]); // own CL row, removed even when the team list misses it
    expect(view(PL, '359')).toEqual(['S']);
    expect(view('nba')).toEqual(['N']);
    expect(snapshot()).not.toBe(before);
  });

  it('a team missing from the supplied roster keeps its other competitions\' links', async () => {
    await state().unlinkLeague(CL, ['86']);
    await restart();
    expect(view(PL)).toEqual(['A', 'B']);
    expect(table.has(`${CL}:364:C`)).toBe(false);
    expect(view(PL, '359')).toEqual(['S']);
  });

  it('is disabled until the loaded roster belongs to the selected league', () => {
    const plRoster = [{ id: '364' }, { id: '359' }];
    expect(rosterForUnlinkAll(CL, PL, plRoster)).toBeNull();
    expect(rosterForUnlinkAll(CL, null, plRoster)).toBeNull();
    expect(rosterForUnlinkAll(CL, CL, [{ id: '86' }])).toEqual(['86']);
  });
});

describe('concurrent unlinks', () => {
  it('unlinking two of three streams at once leaves only the third after a restart', async () => {
    for (const s of ['A', 'B', 'C']) table.set(`nba:7:${s}`, row('nba', '7', s, 'ABC'.indexOf(s), 100));
    await restart();
    await Promise.all([state().unlinkTeamChannel('nba', '7', 'A'), state().unlinkTeamChannel('nba', '7', 'B')]);
    await restart();
    expect(view('nba', '7')).toEqual(['C']);
    expect(table.get('nba:7:C')?.priority).toBe(0);
  });

  it('unlink all in league while one stream is unlinked does not bring the backup back', async () => {
    await Promise.all([state().unlinkLeague(PL, ['364']), state().unlinkTeamChannel(PL, '364', 'A')]);
    await restart();
    expect(view(PL)).toEqual([]);
    expect(view(PL, '359')).toEqual([]);
  });

  it('a reorder running alongside unlink all in league does not save the cleared rows again', async () => {
    await Promise.all([state().unlinkLeague(PL, ['364']), state().reorderTeamLinks(PL, '364', ['B', 'A'])]);
    await restart();
    expect(view(PL)).toEqual([]);
  });
});

describe('legacy row migration', () => {
  it('keeps the canonical row when a legacy copy of the same stream exists', async () => {
    table.set('nba:9:A', row('nba', '9', 'A', 0, 100));
    table.set('nba:9:B', row('nba', '9', 'B', 1, 100));
    table.set('nba:9', { ...row('nba', '9', 'B', 0, 50), id: 'nba:9' });
    await restart();
    await restart();
    expect(table.has('nba:9')).toBe(false);
    expect(table.get('nba:9:B')?.priority).toBe(1);
    expect(getTeamLinks(state().links, 'nba', '9').map((l) => [l.stream_id, l.priority])).toEqual([['A', 0], ['B', 1]]);
  });

  it('a playlist removed after the migration read does not bring its legacy link back', async () => {
    table.set('nba:11', { ...row('nba', '11', 'P', 0, 50), id: 'nba:11', source_id: 'gone' });
    hooks.afterRead = () => table.delete('nba:11'); // playlist removal lands right after the read
    await restart();
    expect(table.has('nba:11:P')).toBe(false);
    expect(view('nba', '11')).toEqual([]);
    await restart();
    expect(view('nba', '11')).toEqual([]);
  });
});
