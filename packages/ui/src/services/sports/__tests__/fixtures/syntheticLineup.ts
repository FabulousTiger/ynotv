// A realistic provider line-up for 26 Dec 2026 (names as IPTV providers write them) with
// EPG in effective UTC times. Includes generic titles, other countries' copies and distractors.
import type { StoredChannel } from '../../../../db';
import type { Candidate } from '../../streamRanking';

const T = (hhmm: string) => Date.parse(`2026-12-26T${hhmm}:00Z`);

type Row = [name: string, category: string, programs: [string, string, string][]];

const ROWS: Row[] = [
  ['NO| V SPORT PREMIER LEAGUE FHD', 'NORWAY | SPORT', [
    ['12:00', '14:30', 'Premier League: Aston Villa - Leeds'],
    ['14:30', '17:00', 'Premier League: Tottenham - Bournemouth'],
    ['17:00', '19:45', 'Lørdagsfotball'],
    ['19:45', '22:15', 'Premier League: Newcastle - Man City'],
  ]],
  ['NO| V SPORT PREMIER LEAGUE 1 HD', 'NORWAY | SPORT', [['14:30', '17:00', 'Everton - Sunderland']]],
  ['NO| V SPORT PREMIER LEAGUE 2 HD', 'NORWAY | SPORT', [['14:30', '17:00', 'Fulham – Brighton']]],
  ['NO| V SPORT PREMIER LEAGUE 3 HD', 'NORWAY | SPORT', [['14:30', '17:00', 'Premier League']]],
  ['NO: V Sport 1 HD', 'NORWAY | SPORT', [
    ['12:00', '14:30', 'Championship: Sheffield Utd - Middlesbrough'],
    ['14:30', '17:00', 'Championship: Blackburn - Birmingham'],
  ]],
  ['NO: V Sport Golf', 'NORWAY | SPORT', [['06:00', '23:59', 'Golf: PGA Tour - høydepunkter']]],
  ['|NO| TV 2 Sport 1 HD', 'NORWAY | SPORT', [['12:00', '14:30', 'Championship: Bolton - Burnley']]],
  ['|NO| TV 2 Sport 2', 'NORWAY | SPORT', [['12:00', '23:59', 'Håndball: Julecup']]],
  ['NO| DAZN 1', 'NORWAY | SPORT', [['12:00', '14:30', 'Jupiler Pro League: Club Brugge - Charleroi']]],
  ['SE: V Sport Premier League', 'SWEDEN | SPORT', [['17:00', '19:45', 'Hull City - Liverpool']]],
  ['UK: Sky Sports Main Event FHD', 'UK | SPORTS', [
    ['12:00', '14:30', 'Sheffield United v Middlesbrough'],
    ['17:00', '19:45', 'Saturday Night Football'],
    ['19:45', '22:15', 'Live PL: Newcastle v Man City'],
  ]],
  ['UK: Sky Sports Premier League HD', 'UK | SPORTS', [
    ['17:00', '19:45', 'Live PL: Hull v Liverpool'],
    ['19:45', '22:15', 'Live PL: Newcastle v Man City'],
  ]],
  ['UK: Sky Sports Football', 'UK | SPORTS', [['14:30', '17:00', 'Live EFL: Peterborough v Wycombe']]],
  ['UK: TNT Sports 1 HD', 'UK | SPORTS', [['12:00', '14:45', 'Live Premier League: Aston Villa v Leeds United']]],
  ['UK: TNT Sports 2', 'UK | SPORTS', [['12:00', '23:59', 'Live Rugby: Premiership']]],
  ['UK: BBC One HD', 'UK | ENTERTAINMENT', [['14:30', '17:00', 'Final Score']]],
  ['DE: Sky Sport Premier League', 'GERMANY', [['17:00', '19:45', 'Hull City - FC Liverpool']]],
  ['US: Peacock Premium 1', 'USA | SPORTS', [['14:30', '17:00', 'Tottenham Hotspur vs. AFC Bournemouth']]],
  ['US: NBC HD', 'USA | SPORTS', [['17:00', '19:45', 'Premier League: Hull City vs. Liverpool']]],
  ['LFCTV', 'UK | SPORTS', [['17:00', '19:45', 'Liverpool: Classic Matches']]],
  ['EPL 05: Ipswich Town vs Brentford', 'EVENTS', []],
  ['NO| Eurosport Norge', 'NORWAY | SPORT', [['12:00', '23:59', 'Hopp: Firebakkeuka']]],
];

export function syntheticCandidates(): Candidate[] {
  return ROWS.map(([name, categoryName, programs], i) => ({
    channel: { stream_id: `s${i + 1}`, name, source_id: 'src1', category_ids: ['1'] } as unknown as StoredChannel,
    categoryName,
    programs: programs.map(([s, e, title]) => ({ title, start: T(s), end: T(e) })),
  }));
}

export const SYNTHETIC_ROWS = ROWS;
