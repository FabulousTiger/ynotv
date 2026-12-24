// Regression tests for team -> channel auto-linking, using real channel names from a provider list
// (a small sample; the private list itself is never committed).
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { DatabaseSync } from 'node:sqlite';

const sqlite = new DatabaseSync(':memory:');
vi.mock('../../../db', () => ({
  db: { query: async (sql: string, params: unknown[] = []) => sqlite.prepare(sql).all(...(params as any[])) },
}));

import type { StoredChannel } from '../../../db';
import {
  scoreChannelForTeam,
  shouldAutoAssign,
  isEventChannel,
  matchTeamsToChannels,
  getTeamChannelSuggestions,
} from '../teamChannelMatcher';

const T = (id: string, name: string, shortName: string) => ({ id, name, shortName, leagueId: 'soccer-eng.1' }) as any;
const LIVERPOOL = T('364', 'Liverpool', 'Liverpool');
const ARSENAL = T('359', 'Arsenal', 'Arsenal');
const CHELSEA = T('363', 'Chelsea', 'Chelsea');
const EVERTON = T('368', 'Everton', 'Everton');
const FULHAM = T('370', 'Fulham', 'Fulham');
const BRENTFORD = T('337', 'Brentford', 'Brentford');
const VILLA = T('362', 'Aston Villa', 'Aston Villa');
const PALACE = T('384', 'Crystal Palace', 'C Palace');
const BOURNEMOUTH = T('349', 'AFC Bournemouth', 'Bournemouth');
const BRIGHTON = T('331', 'Brighton & Hove Albion', 'Brighton');
const MAN_CITY = T('382', 'Manchester City', 'Man City');
const MAN_UTD = T('360', 'Manchester United', 'Man Utd');
const LEEDS = T('357', 'Leeds United', 'Leeds');
const NEWCASTLE = T('361', 'Newcastle United', 'Newcastle');
const SUNDERLAND = T('366', 'Sunderland', 'Sunderland');
const SPURS = T('367', 'Tottenham Hotspur', 'Spurs');

const SPORT = 'UK| SPORT ᴴᴰ';
const EPL = 'UK| EPL PREMIER LEAGUE PPV';
const ch = (name: string) => ({ stream_id: name, name, alias: undefined, source_id: 's1', category_ids: [] }) as unknown as StoredChannel;
const score = (name: string, team: any, category = '') => scoreChannelForTeam(ch(name), team, undefined, category);

describe('team channel scoring with real provider names', () => {
  it('accepts clubs whose names are also in the city list (Liverpool, Arsenal, Chelsea, Everton...)', () => {
    for (const [name, team] of [
      ['UK: EPL LIVERPOOL', LIVERPOOL], ['UK: EPL ARSENAL', ARSENAL], ['UK: EPL CHELSEA', CHELSEA],
      ['UK: EPL EVERTON', EVERTON], ['UK: EPL FULHAM', FULHAM], ['UK: EPL BRENTFORD', BRENTFORD],
      ['UK: EPL ASTON VILLA', VILLA], ['UK: EPL CRYSTAL PALACE', PALACE], ['UK: EPL AFC BOURNEMOUTH', BOURNEMOUTH],
      ['UK: EPL BRIGHTON', BRIGHTON], ['UK: EPL TOTTENHAM', SPURS], ['UK: EPL NEWCASTLE UTD', NEWCASTLE],
      ['UK: EPL LEEDS', LEEDS], ['UK: MANCHESTER UNITED ᴴᴰ ◉', MAN_UTD],
    ] as const) {
      const c = score(name, team, EPL);
      expect(c, name).not.toBeNull();
      expect(c!.score, name).toBeGreaterThanOrEqual(0.95);
    }
  });

  it('ranks the club TV channel highest and marks it', () => {
    const lfc = score('VIP: LFC TV ᴴᴰ', LIVERPOOL, 'UK| SPORT ᴴᴰ ⱽᴵᴾ')!;
    const epl = score('UK: EPL LIVERPOOL', LIVERPOOL, EPL)!;
    expect(lfc.clubChannel).toBe(true);
    expect(lfc.score).toBeGreaterThan(epl.score);
    expect(score('UK: MUTV ᴿᴬᵂ', MAN_UTD, 'UK| SPORT ᴿᴬᵂ')!.clubChannel).toBe(true);
    expect(score('UK: CHELSEA TV ᴴᴰ ◉', CHELSEA, SPORT)!.clubChannel).toBe(true);
  });

  it('never matches on "City" or "United" alone', () => {
    for (const name of ['US: SPACE CITY HD', 'BG: CITY TV', 'IR: CITY TV ᶠ ᴴᴰ', 'CHAMP: STOKE CITY', 'US: FOX NET [RAPID CITY]', 'UK: EPL MANCHESTER UNITED']) {
      expect(score(name, MAN_CITY, SPORT), name).toBeNull();
    }
    for (const name of ['CHAMP: SHEFFIELD UNITED', 'L1: OXFORD UNITED', 'UK: EPL SHEFFIELD UNITED', 'UK: EPL MANCHESTER CITY']) {
      expect(score(name, MAN_UTD, 'UK| CHAMPIONSHIP PPV'), name).toBeNull();
      expect(score(name, NEWCASTLE, 'UK| CHAMPIONSHIP PPV'), name).toBeNull();
    }
  });

  it('skips separator rows, 24/7, film/series and radio channels', () => {
    expect(score('##### UNITED KINGDOM ᴿᴬᵂ #####', MAN_UTD, '8K| SPORT ON AIR ⁸ᴷ')).toBeNull();
    expect(score('24/7: MOONBEAM CITY', MAN_CITY, 'US| 24/7 CARTOON ᴿᴬᵂ ⁶⁰ᶠᵖˢ')).toBeNull();
    expect(score('24/7: MADE IN CHELSEA', CHELSEA, 'US| 24/7 REALITY ᴿᴬᵂ ⁶⁰ᶠᵖˢ')).toBeNull();
    expect(score('PRIME: MADE IN CHELSEA ᴿᴬᵂ', CHELSEA, 'DE| PRIME ᴿᴬᵂ ⁶⁰ᶠᵖˢ')).toBeNull();
    expect(score('US: SUNDERLAND TIL I DIE ᴿᴬᵂ', SUNDERLAND, 'US| NETFLIX ON AIR ᴿᴬᵂ ⁶⁰ᶠᵖˢ')).toBeNull();
    expect(score('UK: BBC RADIO LEEDS ᴿᴬᵂ', LEEDS, 'UK| BBC IPLAYER ᴿᴬᵂ')).toBeNull();
    expect(score('AU: 9NOW CHANNEL 9 (NEWCASTLE) ᴿᴬᵂ', NEWCASTLE, 'AU| 9NOW ᴿᴬᵂ')).toBeNull();
  });

  it('never offers match-specific event channels as a fixed team link', () => {
    const events = [
      'AU (STAN 37) | Hull City v Leeds United  Premier League Matchweek 18 2026/2027 (2026-12-30 06:20:50)',
      'PSF03 | 16:00 Newcastle United vs Strasbourg',
      'UEFA | 14 - Panathinaikos vs Brighton & Hove Albion 8:00 PM',
      'FA Player 06 : Portsmouth vs Sunderland // UK Sun 9 Feb 3:00pm // ET Sun 9 Feb 10:00am',
      '(MX) (Disney 020) | Sheffield United vs. Hull City (2026-04-11 07:50:10)',
    ];
    for (const name of events) expect(isEventChannel(name), name).toBe(true);
    expect(score(events[0], LEEDS, 'US| STAN PPV')).toBeNull();
    expect(score(events[1], NEWCASTLE, 'UK| PSF PPV')).toBeNull();
    for (const name of ['UK: EPL LIVERPOOL', 'VIP: LFC TV ᴴᴰ', 'UK: MANCHESTER UNITED ᴴᴰ ◉']) {
      expect(isEventChannel(name), name).toBe(false);
    }
  });

  it('rejects another city\'s team with the same nickname', () => {
    expect(score('NBA: SAN ANTONIO SPURS ᴴᴰ', SPURS, 'US| NBA TEAM PPV')).toBeNull();
  });

  it('only auto-links a confident best match', () => {
    expect(shouldAutoAssign([score('VIP: LFC TV ᴴᴰ', LIVERPOOL, SPORT)!])).toBe(true);
    const weak = score('NO| Liverpool', LIVERPOOL)!;
    expect(weak.score).toBeLessThan(0.95);
    expect(shouldAutoAssign([weak])).toBe(false);
    expect(shouldAutoAssign([])).toBe(false);
  });
});

describe('matchTeamsToChannels over a channel table', () => {
  const ROWS: [string, string, string][] = [
    ['1', 'VIP: LFC TV ᴴᴰ', 'c1'],
    ['2', 'UK: EPL LIVERPOOL', 'c2'],
    ['3', 'UK: EPL MANCHESTER CITY', 'c2'],
    ['4', 'US: SPACE CITY HD', 'c1'],
    ['5', '24/7: MOONBEAM CITY', 'c3'],
    ['6', '##### UNITED KINGDOM ᴿᴬᵂ #####', 'c4'],
    ['7', 'UK: MUTV ᴿᴬᵂ', 'c1'],
    ['8', 'CHAMP: SHEFFIELD UNITED', 'c5'],
    ['9', 'AU (STAN 37) | Hull City v Leeds United  Premier League Matchweek 18 2026/2027 (2026-12-30 06:20:50)', 'c6'],
    ['10', 'UK: EPL LEEDS', 'c2'],
    ['11', 'UK: BBC RADIO LEEDS ᴿᴬᵂ', 'c7'],
  ];
  const CATS: [string, string][] = [
    ['c1', 'UK| SPORT ᴴᴰ'], ['c2', 'UK| EPL PREMIER LEAGUE PPV'], ['c3', 'US| 24/7 CARTOON ᴿᴬᵂ'],
    ['c4', '8K| SPORT ON AIR ⁸ᴷ'], ['c5', 'UK| CHAMPIONSHIP PPV'], ['c6', 'US| STAN PPV'], ['c7', 'UK| BBC IPLAYER ᴿᴬᵂ'],
  ];

  beforeAll(() => {
    sqlite.exec('CREATE TABLE channels (stream_id TEXT PRIMARY KEY, name TEXT, alias TEXT, source_id TEXT, category_ids TEXT, enabled INTEGER)');
    sqlite.exec('CREATE TABLE categories (category_id TEXT PRIMARY KEY, source_id TEXT, category_name TEXT)');
    const insCh = sqlite.prepare('INSERT INTO channels VALUES (?, ?, NULL, ?, ?, 1)');
    for (const [id, name, cat] of ROWS) insCh.run(id, name, 's1', JSON.stringify([cat]));
    const insCat = sqlite.prepare('INSERT INTO categories VALUES (?, ?, ?)');
    for (const [id, name] of CATS) insCat.run(id, 's1', name);
    (globalThis as any).window = (globalThis as any).window || {};
    (globalThis as any).window.storage = { getSources: async () => ({ data: [{ id: 's1', enabled: true }] }) };
  });

  it('links each club to its own channel, club TV first, and leaves the rest out', async () => {
    const res = await matchTeamsToChannels('soccer-eng.1', [LIVERPOOL, MAN_CITY, MAN_UTD, LEEDS]);
    const by = Object.fromEntries(res.suggestions.map((s) => [s.team.name, s]));
    expect(by['Liverpool'].candidates.map((c) => c.channel.name)).toEqual(['VIP: LFC TV ᴴᴰ', 'UK: EPL LIVERPOOL']);
    expect(by['Manchester City'].candidates.map((c) => c.channel.name)).toEqual(['UK: EPL MANCHESTER CITY']);
    expect(by['Manchester United'].candidates.map((c) => c.channel.name)).toEqual(['UK: MUTV ᴿᴬᵂ']);
    expect(by['Leeds United'].candidates.map((c) => c.channel.name)).toEqual(['UK: EPL LEEDS']);
    expect(res.suggestions.every((s) => s.autoAssign)).toBe(true);
  });

  it('gives the manual picker the same clean list', async () => {
    const c = await getTeamChannelSuggestions(MAN_CITY);
    expect(c.map((x) => x.channel.name)).toEqual(['UK: EPL MANCHESTER CITY']);
  });
});
