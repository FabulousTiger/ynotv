// Provider spellings of stations a TV listing names. Labels are made up; the station names are public brands.
import { describe, expect, it } from 'vitest';
import { broadcasterForChannel, mergeBroadcasterTables } from '../broadcasters';
import { parseChannelLabel } from '../channelLabels';
import { rankCandidates, type Candidate } from '../streamRanking';

const tables = mergeBroadcasterTables(null);
const event = { start: Date.parse('2026-12-26T15:00:00Z'), home: 'Everton', away: 'Sunderland', leagueId: 'soccer-eng.1' };
const base = (name: string, category?: string, epg?: string) => parseChannelLabel(name, category, epg).base;
const row = (name: string, categoryName = 'XX| Example'): Candidate =>
  ({ channel: { stream_id: name, name, source_id: 's1', category_ids: [] } as any, categoryName, programs: [] });
const listed = (names: string[], country: string, broadcasters: string[]) =>
  rankCandidates(names.map((n) => row(n)), event, [{ country, broadcasters }], tables)
    .flatMap((r) => [r, ...(r.copies ?? [])]).filter((r) => r.evidence === 'listed').map((r) => r.name);

describe('Sky Sports spelled "SKY SPORT"', () => {
  it('is the UK station with a UK label, for every station', () => {
    const cases = { 'Sky Sports Main Event': 'MAIN EVENT', 'Sky Sports Premier League': 'PREMIER LEAGUE', 'Sky Sports Football': 'FOOTBALL', 'Sky Sports+ HD': '+', 'Sky Sports Mix': 'MIX' };
    for (const [listing, station] of Object.entries(cases)) {
      const name = `UK: SKY SPORT ${station} HD`;
      expect(listed([name], 'gb', [listing])).toEqual([name]);
    }
    const label = parseChannelLabel('UK: SKY SPORT CRICKET');
    expect(broadcasterForChannel(label.base, tables, label.regions)?.id).toBe('sky-gb');
  });

  it('stays its own brand in Germany, Italy and New Zealand', () => {
    for (const cc of ['DE', 'IT', 'NZ']) expect(base(`${cc}: SKY SPORT PREMIER LEAGUE`)).toBe('sky sport premier league');
    expect(listed(['DE: SKY SPORT PREMIER LEAGUE', 'IT: SKY SPORT FOOTBALL'], 'gb', ['Sky Sports Premier League', 'Sky Sports Football'])).toEqual([]);
    expect(base('4K: SKY SPORT 1')).toBe('sky sport 1');
  });
});

describe('Nordic labels with the service before the station', () => {
  it('reads "VIAPLAY TV3 MAX", "VIAPLAY TV3+", "VIAPLAY SEE" and "TV 3 +" as the station', () => {
    expect(listed(['DK: VIAPLAY TV3 MAX', 'DK: VIAPLAY TV3+ HD', 'DK: VIAPLAY TV3 SPORT', 'DK: VIAPLAY SEE HD'], 'dk', ['TV3 Max', 'TV3 Plus', 'TV3 Sport', 'See']).sort())
      .toEqual(['DK: VIAPLAY SEE HD', 'DK: VIAPLAY TV3 MAX', 'DK: VIAPLAY TV3 SPORT', 'DK: VIAPLAY TV3+ HD']);
    expect(listed(['NO: TV 3 +'], 'no', ['TV3+ NO'])).toEqual(['NO: TV 3 +']);
    expect(listed(['SE: VIAPLAY V SPORT 1'], 'se', ['V Sport 1'])).toEqual(['SE: VIAPLAY V SPORT 1']);
  });

  it('leaves Viaplay\'s own channels and other countries alone', () => {
    expect(base('SE: VIAPLAY SPORT')).toBe('viaplay sport');
    expect(base('DK: VIAPLAY SPORT NEWS')).toBe('viaplay sport news');
    expect(base('DK: TV3 PULS')).toBe('tv3 puls');
    expect(base('PT: SPORT TV 3')).toBe('sport tv 3');
    expect(base('EE: TV 3 PLUS')).toBe('tv 3 plus');
  });
});

describe('Sky Sports UHD', () => {
  it('finds "SKY SPORTS 1 (UHD/4K)" for the UHD listing names, never the plain "SKY SPORTS 1"', () => {
    const uhd = ['UK: SKY SPORTS 1 (UHD/4K)', 'UK: SKY SPORTS 1 4K AND 2160P'];
    for (const listing of ['Sky Sports UHD 1', 'Sky Sports Ultra HDR']) {
      expect(listed([...uhd, 'UK: SKY SPORTS 1 HD'], 'gb', [listing]).sort()).toEqual([...uhd].sort());
    }
    expect(listed(uhd, 'gb', ['Sky Sports UHD 2'])).toEqual([]);
    expect(base('4K: SKY SPORTS 1', 'UK| EXAMPLE')).toBe('sky sports uhd 1');
    expect(base('UK: SKY SPORTS MAIN EVENT 4K AND 2160P')).toBe('sky sports main event');
  });
});
