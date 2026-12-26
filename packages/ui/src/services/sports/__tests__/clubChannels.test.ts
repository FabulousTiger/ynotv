// Channels named after one club of the fixture. All labels and categories are made up.
import { describe, expect, it } from 'vitest';
import { mergeBroadcasterTables } from '../broadcasters';
import { buildMatchPanelRows } from '../matchPanel';
import { rankCandidates, type Candidate } from '../streamRanking';

const tables = mergeBroadcasterTables(null);
const start = Date.parse('2026-12-26T15:00:00Z');
const event = { start, home: 'Millwall', away: 'Swansea City', awayShort: 'SWA', leagueId: 'soccer-eng.2' };
const row = (name: string, categoryName = 'UK| Example', programs: Candidate['programs'] = []): Candidate =>
  ({ channel: { stream_id: `${name}#${categoryName}`, name, source_id: 's1', category_ids: [] } as any, categoryName, programs });
const rank = (rows: Candidate[], ev: any = event, listings: any[] = []) => rankCandidates(rows, ev, listings, tables);
const isClub = (name: string, category?: string, ev: any = event) => rank([row(name, category)], ev)[0]?.evidence === 'club';

describe('club channels', () => {
  it('suggests the channel of the home and of the away club, home first, copies folded', () => {
    const out = rank([row('EFL: SWANSEA CITY'), row('EFL: MILLWALL HD'), row('EFL: MILLWALL SD'), row('EFL: WATFORD')]);
    expect(out.map((r) => [r.name, r.evidence, r.matchReason, r.copies?.length])).toEqual([
      ['EFL: MILLWALL HD', 'club', 'Club channel: Millwall', 1],
      ['EFL: SWANSEA CITY', 'club', 'Club channel: Swansea City', undefined],
    ]);
  });

  it('reads the league from the prefix, from a leading word or from the category', () => {
    for (const [name, category] of [
      ['LEAGUE2X: Swansea City', undefined], ['L1 | Millwall', undefined], ['UK| EPL MILLWALL FC', undefined], ['Swansea', 'UK| CHAMPIONSHIP EXAMPLE'],
      ['UK: MILLWALL', 'UK| EXAMPLE FOOTBALL'], ['EFL - Millwall ᴴᴰ', undefined],
    ] as [string, string | undefined][]) expect([name, isClub(name, category)]).toEqual([name, true]);
  });

  it('leaves out names that only look like the club', () => {
    for (const [name, category] of [
      ['US: MILLWALL HD', 'US| LOCAL STATIONS'], // a station in a town
      ['UK: MILLWALL', 'UK| Example'], // nothing says football
      ['UK: MILLWALL TV', 'UK| EXAMPLE FOOTBALL'], // the club's magazine channel
      ['EFL RADIO: MILLWALL', undefined], ['EFL REPLAY: MILLWALL', undefined], ['UK: MILLWALL', 'UK| EXAMPLE FOOTBALL 24/7'],
      ['EFL WOMEN: MILLWALL', undefined], ['WSL | Millwall', undefined], ['EFL U21: MILLWALL', undefined],
      ['CHAMPIONSHIP: MILLWALL', 'UK| RUGBY'], ['UK: MILLWALL', 'UK| CRICKET CHAMPIONSHIP'],
      ['SERIE A: MILLWALL', undefined], ['PREMIER LEAGUE: MILLWALL', 'UA| EXAMPLE'], ['UK: MILLWALL', 'SPFL | CHAMPIONSHIP'],
      ['EFL: MILLWALL SWANSEA', undefined],
    ] as [string, string | undefined][]) expect([name, isClub(name, category)]).toEqual([name, false]);
  });

  it('is not used for a women\'s fixture or a league without a known country', () => {
    expect(isClub('EFL: MILLWALL', undefined, { ...event, leagueId: 'soccer-eng.w.1' })).toBe(false);
    expect(isClub('EFL: EVERTON', undefined, { start, home: 'Everton', away: 'Colo Colo', leagueId: 'soccer-chi.1' })).toBe(false);
  });

  it('works for other countries\' leagues and for European cups', () => {
    const roma = { start, home: 'AS Roma', away: 'Celtic', leagueId: 'soccer-uefa.europa' };
    expect(isClub('SERIE A: ROMA', 'IT| Example', roma)).toBe(true);
    expect(isClub('SERIE A: ROMA', 'UK| Example', roma)).toBe(true);
    expect(isClub('SPFL: CELTIC', undefined, roma)).toBe(true);
    expect(isClub('LIGA MX: ROMA', 'MX| Example', roma)).toBe(false);
  });

  it('ranks below listed channels and names of both teams, above the broadcaster\'s other channels', () => {
    const out = rank(
      [row('UK: SKY SPORTS MIX'), row('EFL: MILLWALL'), row('SVC 04: Millwall vs Swansea City 26/12'), row('UK: SKY SPORTS FOOTBALL')],
      event, [{ country: 'gb', broadcasters: ['Sky Sports Football'] }],
    );
    expect(out.map((r) => r.evidence)).toEqual(['listed', 'name', 'club', 'family']);
    const panel = buildMatchPanelRows([], out);
    expect(panel.map((r) => r.group)).toEqual(['showing', 'showing', 'might', 'might']);
    expect(panel[2].channel.name).toBe('EFL: MILLWALL');
  });

  it('drops the club channel while its own guide names another match', () => {
    const other = [{ title: 'Watford v Stoke City', start, end: start + 2 * 3600_000 }];
    expect(rank([row('EFL: MILLWALL', undefined, other)])).toEqual([]);
  });

  it('leaves out another fixture whose second team is the club', () => {
    for (const name of ['EFL: Watford - Millwall FHD', 'EFL Watford – Millwall', 'EFL - Watford - Millwall HD', 'Championship Watford - Swansea City |']) {
      expect([name, isClub(name, 'UK| EXAMPLE FOOTBALL')]).toEqual([name, false]);
    }
    for (const name of ['UK - EFL - Millwall', 'EFL Championship 26/27 - Millwall HD']) expect([name, isClub(name)]).toEqual([name, true]);
    const out = rank([row('EFL: Watford - Millwall FHD'), row('EFL: MILLWALL HD')]);
    expect(out[0]).toMatchObject({ name: 'EFL: MILLWALL HD', evidence: 'club' });
  });

  it('keeps a copy whose guide names another match out of the club row, also when the name search found it', () => {
    const other = [{ title: 'Watford v Stoke City', start, end: start + 2 * 3600_000 }];
    const out = rank([{ ...row('EFL: MILLWALL HD', undefined, other), legacyHit: true }, row('EFL: MILLWALL FHD')]);
    expect(buildMatchPanelRows([], out).map((r) => r.channel.name)).toEqual(['EFL: MILLWALL FHD']);
  });

  it('knows the short names of single-club towns, and never those of shared cities', () => {
    const against = (home: string, homeShort: string) => ({ start, home, homeShort, away: 'Millwall', leagueId: 'soccer-eng.2' });
    for (const [team, short, label] of [
      ['Swansea City', 'SWA', 'SWANSEA'], ['Stoke City', 'STK', 'STOKE'], ['Derby County', 'DER', 'DERBY'], ['Coventry City', 'COV', 'COVENTRY'],
      ['Preston North End', 'PNE', 'PRESTON'], ['Oxford United', 'OXF', 'OXFORD UTD'],
    ]) expect([label, isClub(`EFL: ${label}`, undefined, against(team, short))]).toEqual([label, true]);
    for (const [team, short, label] of [
      ['Bristol City', 'Bristol', 'BRISTOL'], ['Sheffield United', 'Sheffield', 'SHEFFIELD'], ['Birmingham City', 'Birmingham', 'BIRMINGHAM'],
      ['Nottingham Forest', 'Nottingham', 'NOTTINGHAM'], ['Manchester United', 'Manchester', 'MANCHESTER'],
    ]) expect([label, isClub(`EFL: ${label}`, undefined, against(team, short))]).toEqual([label, false]);
  });

  it('reads L1 and L2 as Ligue 1 and 2 for a French fixture', () => {
    const lyon = { start, home: 'Lyon', away: 'Lens', leagueId: 'soccer-fra.1' };
    expect(isClub('FR: L1 | LENS', undefined, lyon)).toBe(true);
    expect(isClub('FR: L1 | MILLWALL', 'FR| Example')).toBe(false);
  });
});
