// Differential check for team links (teamChannelMatcher); search queries are unchanged. Approved differences: club TV
// scores 0.99, lone "City"/"United" no longer match, a lone name plus an extra word needs a sports context ("MSG Knicks"
// has none), and ø/æ fold to o/ae so "Bodo Glimt" matches Bodø/Glimt.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../db', () => ({ db: {} }));

import type { StoredChannel } from '../../../db';
import { scoreChannelForTeam, shouldAutoAssign, buildTeamSearchQueries, buildTeamSearchQuery } from '../teamChannelMatcher';

const TEAMS = [
  { id: '1', name: 'Vålerenga', shortName: 'VIF' },
  { id: '2', name: 'Atlético Madrid', shortName: 'ATM' },
  { id: '3', name: 'Manchester City', shortName: 'MNC' },
  { id: '4', name: 'Wolverhampton Wanderers', shortName: 'WOL' },
  { id: '5', name: 'FK Bodø/Glimt', shortName: 'BOD' },
  { id: '6', name: 'Liverpool', shortName: 'LIV' },
  { id: '7', name: 'New York Knicks', shortName: 'NY' },
  { id: '8', name: 'Tottenham Hotspur', shortName: 'TOT' },
];

const CHANNELS = [
  'Valerenga TV', 'Vålerenga TV HD', 'NO| Vålerenga', 'Atletico Madrid TV', 'Atlético TV', 'Man City TV', 'Manchester City TV',
  'MUTV', 'Wolves TV', 'Bodø/Glimt TV', 'Bodo Glimt', 'LFCTV', 'Liverpool TV', 'MSG Knicks', 'Knicksborough', 'Spurs TV',
  'Tottenham Hotspur TV', 'UK: Sky Sports Premier League', 'NO| V Sport Premier League 1',
].map((name, i) => ({ stream_id: `c${i}`, name, alias: undefined, source_id: 's', category_ids: ['1'] }) as unknown as StoredChannel);

describe('team-link behaviour is unchanged', () => {
  it('scores every team/channel pair as before', () => {
    const out: Record<string, unknown> = {};
    for (const t of TEAMS) {
      const cands = CHANNELS.map((c) => scoreChannelForTeam(c, t as any)).filter(Boolean) as any[];
      cands.sort((a, b) => b.score - a.score);
      out[t.name] = {
        candidates: cands.map((c) => [c.channel.name, Math.round(c.score * 1000) / 1000, c.reason, c.matchedTerm]),
        autoAssign: shouldAutoAssign(cands),
      };
    }
    expect(out).toMatchSnapshot();
  });

  it('builds the same legacy search queries', () => {
    const pairs = [['Hull City', 'Liverpool'], ['Newcastle United', 'Manchester City'], ['Vålerenga', 'Rosenborg'], ['Atlético Madrid', 'Real Madrid']];
    const out = pairs.map(([h, a]) => [buildTeamSearchQueries(h, a, 'soccer-eng.1'), buildTeamSearchQuery(h, a, 'soccer-eng.1')]);
    expect(out).toMatchSnapshot();
  });
});
