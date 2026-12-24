import { describe, it, expect, vi, beforeEach } from 'vitest';

// The store transitively imports the Tauri DB layer, which doesn't load in the
// node test environment — stub it out with an in-memory table.
const toArrayMock = vi.fn();
const bulkPutMock = vi.fn();
const putMock = vi.fn();
const deleteMock = vi.fn();

vi.mock('../../db', () => ({
  db: {
    teamChannelLinks: {
      toArray: () => toArrayMock(),
      bulkPut: (...args: unknown[]) => bulkPutMock(...args),
      put: (...args: unknown[]) => putMock(...args),
      delete: (...args: unknown[]) => deleteMock(...args),
    },
  },
  migrateLegacyTeamLink: async () => {},
}));

// getLeagueTeams / matchTeamsToChannels are only used by autoLinkLeague, which
// these tests don't exercise — stub them out so the module graph loads.
vi.mock('../../services/sports', () => ({ getLeagueTeams: vi.fn() }));
vi.mock('../../services/sports/teamChannelMatcher', () => ({ matchTeamsToChannels: vi.fn(), AUTO_LINK_MIN_SCORE: 0.95 }));

import { useTeamChannelLinksStore, getTeamLinks, teamIndexKey } from '../teamChannelLinksStore';
import { getLeagueTeams } from '../../services/sports';
import { matchTeamsToChannels } from '../../services/sports/teamChannelMatcher';

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const resetStore = () => {
  useTeamChannelLinksStore.setState({
    links: [],
    teamIndex: new Map(),
    loaded: false,
    loading: false,
  });
};

beforeEach(() => {
  // mockReset (not clearAllMocks) also drops queued implementations, so a
  // mockRejectedValueOnce from a previous test can't leak into this one.
  vi.clearAllMocks();
  vi.resetAllMocks();
  resetStore();
});

describe('ensureLoaded', () => {
  it('waits for an in-flight load instead of resolving immediately while loading', async () => {
    const gate = deferred<unknown[]>();
    toArrayMock.mockReturnValueOnce(gate.promise);

    const first = useTeamChannelLinksStore.getState().ensureLoaded();
    const second = useTeamChannelLinksStore.getState().ensureLoaded();

    // Neither should resolve until the underlying read completes.
    let firstSettled = false;
    let secondSettled = false;
    void first.then(() => (firstSettled = true));
    void second.then(() => (secondSettled = true));

    await Promise.resolve();
    expect(firstSettled).toBe(false);
    expect(secondSettled).toBe(false);

    gate.resolve([]);
    await Promise.all([first, second]);

    expect(firstSettled).toBe(true);
    expect(secondSettled).toBe(true);
    // The in-flight load was awaited, so a caller racing the initial load
    // sees the loaded links (not an empty set).
    expect(useTeamChannelLinksStore.getState().loaded).toBe(true);
    // Only one read issued for both callers.
    expect(toArrayMock).toHaveBeenCalledTimes(1);
  });

  it('does not mark a failed load as loaded, so the next call retries', async () => {
    toArrayMock.mockRejectedValueOnce(new Error('db unavailable'));
    await useTeamChannelLinksStore.getState().ensureLoaded();

    expect(useTeamChannelLinksStore.getState().loaded).toBe(false);
    expect(useTeamChannelLinksStore.getState().loading).toBe(false);

    // A later call retries and succeeds instead of being stuck on empty state.
    toArrayMock.mockResolvedValueOnce([
      { id: 'nfl:team1:ch1', league_id: 'nfl', team_id: 'team1', stream_id: 'ch1', channel_name: 'Chan 1', priority: 0 },
    ]);
    await useTeamChannelLinksStore.getState().ensureLoaded();

    expect(useTeamChannelLinksStore.getState().loaded).toBe(true);
    expect(useTeamChannelLinksStore.getState().links).toHaveLength(1);
    expect(toArrayMock).toHaveBeenCalledTimes(2);
  });
});

describe('links follow a football team across competitions', () => {
  const pl = { id: 'soccer-eng.1:364:lfc', league_id: 'soccer-eng.1', team_id: '364', stream_id: 'lfc', channel_name: 'LFC TV', priority: 0, updated_at: 1 };
  const cl = { id: 'soccer-uefa.champions:364:epl', league_id: 'soccer-uefa.champions', team_id: '364', stream_id: 'epl', channel_name: 'EPL LIVERPOOL', priority: 0, updated_at: 2 };
  const nfl = { id: 'nfl:1:a', league_id: 'nfl', team_id: '1', stream_id: 'a', channel_name: 'NFL A', priority: 0, updated_at: 1 };
  const nba = { id: 'nba:1:b', league_id: 'nba', team_id: '1', stream_id: 'b', channel_name: 'NBA B', priority: 0, updated_at: 1 };

  it('shows a Premier League link on FA Cup and Champions League cards, keeping every saved row', async () => {
    toArrayMock.mockResolvedValueOnce([pl, cl, nfl, nba]);
    bulkPutMock.mockResolvedValue(undefined);
    await useTeamChannelLinksStore.getState().ensureLoaded();
    const { teamIndex, links } = useTeamChannelLinksStore.getState();

    // Each competition keeps its own primary; a cup without its own links shows the merged list.
    const expected: Record<string, string[]> = {
      'soccer-eng.1': ['lfc', 'epl'],
      'soccer-eng.fa': ['lfc', 'epl'],
      'soccer-uefa.champions': ['epl', 'lfc'],
    };
    for (const [league, streams] of Object.entries(expected)) {
      expect(getTeamLinks(links, league, '364').map((l) => l.stream_id)).toEqual(streams);
      expect(getTeamLinks(links, league, '364').map((l) => l.priority)).toEqual([0, 1]);
    }
    expect(teamIndex.get(teamIndexKey('soccer-eng.fa', '364'))!.map((l) => l.stream_id)).toEqual(['lfc', 'epl']);
    // Same team id in another sport is a different team.
    expect(getTeamLinks(links, 'nfl', '1').map((l) => l.stream_id)).toEqual(['a']);
    expect(getTeamLinks(links, 'nba', '1').map((l) => l.stream_id)).toEqual(['b']);

    // Loading never rewrites saved rows.
    expect(deleteMock).not.toHaveBeenCalled();
    expect(links.map((l) => l.id).sort()).toEqual([pl.id, cl.id, nfl.id, nba.id].sort());
    expect(bulkPutMock).not.toHaveBeenCalled();
  });

  it('shows a stream saved under two competitions once, and unlinking removes both rows', async () => {
    const dup = { ...pl, id: 'soccer-eng.fa:364:lfc', league_id: 'soccer-eng.fa', updated_at: 3 };
    toArrayMock.mockResolvedValueOnce([pl, dup]);
    bulkPutMock.mockResolvedValue(undefined);
    deleteMock.mockResolvedValue(undefined);
    await useTeamChannelLinksStore.getState().ensureLoaded();
    expect(getTeamLinks(useTeamChannelLinksStore.getState().links, 'soccer-eng.1', '364')).toHaveLength(1);

    await useTeamChannelLinksStore.getState().unlinkTeamChannel('soccer-uefa.champions', '364', 'lfc');
    const deleted = deleteMock.mock.calls.map((c) => c[0]);
    expect(deleted).toEqual(expect.arrayContaining([pl.id, dup.id]));
    expect(useTeamChannelLinksStore.getState().links).toEqual([]);
  });

  it('adds a cup-card link as a backup to the league link instead of a second primary', async () => {
    toArrayMock.mockResolvedValueOnce([pl]);
    bulkPutMock.mockResolvedValue(undefined);
    await useTeamChannelLinksStore.getState().ensureLoaded();
    await useTeamChannelLinksStore.getState().linkTeam({ league_id: 'soccer-eng.fa', team_id: '364', stream_id: 'x', channel_name: 'X' });
    const ordered = getTeamLinks(useTeamChannelLinksStore.getState().links, 'soccer-uefa.champions', '364');
    expect(ordered.map((l) => [l.stream_id, l.priority])).toEqual([['lfc', 0], ['x', 1]]);
  });
});

describe('autoLinkLeague', () => {
  it('auto-applies only confident candidates, even when the league floor is lower', async () => {
    toArrayMock.mockResolvedValueOnce([]);
    bulkPutMock.mockResolvedValue(undefined);
    const team = { id: '364', name: 'Liverpool' };
    vi.mocked(getLeagueTeams).mockResolvedValue([team] as any);
    const cand = (id: string, score: number) => ({ channel: { stream_id: id, name: id, source_id: 's' }, score, reason: 'name', matchedTerm: '' });
    const s = { leagueId: 'soccer-eng.1', team, candidates: [cand('lfc', 0.99), cand('other', 0.8)], autoAssign: true };
    vi.mocked(matchTeamsToChannels).mockResolvedValue({ leagueId: 'soccer-eng.1', suggestions: [s], autoLinked: [s], reviewable: [] } as any);

    const res = await useTeamChannelLinksStore.getState().autoLinkLeague('soccer-eng.1', {
      matchMode: 'both', sourceIds: [], categoryIds: [], minConfidence: 0.7, maxCandidatesPerTeam: 3, autoApply: true,
    });
    expect(res.autoLinked).toBe(1);
    expect(bulkPutMock).toHaveBeenCalledTimes(1);
    expect(bulkPutMock.mock.calls[0][0].map((l: any) => l.stream_id)).toEqual(['lfc']);
  });
});

describe('mutations after a failed load', () => {
  it('does not write when links failed to load', async () => {
    // Persistent rejection: linkTeamAtSlot calls ensureLoaded() again under
    // the hood, which must also fail rather than fall through to a write.
    toArrayMock.mockRejectedValue(new Error('db unavailable'));
    await useTeamChannelLinksStore.getState().ensureLoaded();

    await useTeamChannelLinksStore.getState().linkTeamAtSlot(
      {
        league_id: 'nfl',
        team_id: 'team1',
        stream_id: 'ch1',
        channel_name: 'Chan 1',
      },
      0
    );

    expect(bulkPutMock).not.toHaveBeenCalled();
    expect(useTeamChannelLinksStore.getState().links).toEqual([]);
  });
});