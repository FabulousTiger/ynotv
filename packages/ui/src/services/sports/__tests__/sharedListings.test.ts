// A TV listing that cannot prove a channel: streaming names, and one channel named for several matches at once.
import { describe, expect, it } from 'vitest';
import { mergeBroadcasterTables } from '../broadcasters';
import { rankCandidates, type Candidate } from '../streamRanking';
import { clearTvListingsMemory, getEventListings, listedBroadcasterNames } from '../tvListings';

const tables = mergeBroadcasterTables(null);
const start = Date.parse('2026-12-26T15:00:00Z');
const event = { start, home: 'Millwall', away: 'Swansea City', leagueId: 'soccer-eng.2' };
const row = (name: string): Candidate =>
  ({ channel: { stream_id: name, name, source_id: 's1', category_ids: [] } as any, categoryName: 'XX| Example', programs: [] });
const evidence = (name: string, broadcasters: string[], shared?: string[], country = 'gb') =>
  rankCandidates([row(name)], event, [{ country, broadcasters, shared }], tables)[0]?.evidence;

const page = (matches: [string, string, string, string[]][]) =>
  `<script type="application/ld+json">${JSON.stringify(matches.map(([home, away, startDate, names]) => ({
    '@type': 'SportsEvent', startDate, homeTeam: { name: home }, awayTeam: { name: away },
    broadcastEvent: { publishedOn: names.map((name) => ({ name })) },
  })))}</script>`;

describe('Sky Sports+ in a listing', () => {
  it('plain "Sky Sports+" and "Sky Sports+ app" are the stream, never the TV channel', () => {
    for (const name of ['Sky Sports+', 'Sky Sports+ app', 'Sky Sports Plus']) {
      expect(evidence('UK: SKY SPORTS+ HD', [name])).not.toBe('listed');
      expect(evidence('UK: SKY SPORTS FOOTBALL', [name])).not.toBe('family');
    }
  });

  it('"Sky Sports+ HD" is the TV channel', () => {
    expect(evidence('UK: SKY SPORTS+ HD', ['Sky Sports+', 'Sky Sports+ HD'])).toBe('listed');
    expect(evidence('UK: SKY SPORTS+ HD', ['Sky Sports+ HD'], undefined, 'ie')).toBe('listed');
  });

  it('no streaming name makes a channel exact', () => {
    for (const [listing, channel, country] of [
      ['ESPN+', 'US: ESPN+ HD', 'us'], ['Paramount+', 'US: PARAMOUNT+ HD', 'us'], ['NOW', 'UK: NOW HD', 'gb'], ['TSN+', 'CA: TSN+ HD', 'ca'],
    ]) expect([listing, evidence(channel, [listing], undefined, country)]).toEqual([listing, undefined]);
  });

  it('keeps streaming names for the match card, marked as streaming', () => {
    expect(listedBroadcasterNames([{ country: 'gb', broadcasters: ['Sky Sports Football', 'Sky Sports+', 'NOW'] }])).toEqual([
      { name: 'Sky Sports Football', country: 'gb' },
      { name: 'Sky Sports+', country: 'gb', streaming: true },
      { name: 'NOW', country: 'gb', streaming: true },
    ]);
  });
});

describe('one channel named for several matches at the same time', () => {
  const listing = async (matches: [string, string, string, string[]][]) => {
    clearTvListingsMemory(['no']);
    return (await getEventListings({ start, home: event.home, away: event.away }, ['no'], async (url) => (url.endsWith('/no') ? page(matches) : null)))[0];
  };

  it('is only a hint; the name given to this match alone is still proof', async () => {
    const l = await listing([
      ['Millwall', 'Swansea City', '2026-12-26T15:00:00Z', ['V Sport 1', 'V Sport 2']],
      ['Watford', 'Stoke City', '2026-12-26T15:30:00Z', ['V Sport 1']],
    ]);
    expect(l.shared).toEqual(['V Sport 1']);
    expect(evidence('NO: V SPORT 1', l.broadcasters, l.shared, 'no')).toBe('family');
    expect(evidence('NO: V SPORT 2', l.broadcasters, l.shared, 'no')).toBe('listed');
  });

  it('a goals show, a later match or the same match listed twice leaves the listing as proof', async () => {
    const l = await listing([
      ['Millwall', 'Swansea City', '2026-12-26T15:00:00Z', ['V Sport 1']],
      ['Millwall FC', 'Swansea', '2026-12-26T15:00:00Z', ['V Sport 1']],
      ['Goals Show', 'Championship', '2026-12-26T14:45:00Z', ['V Sport 1']],
      ['Watford', 'Stoke City', '2026-12-26T17:30:00Z', ['V Sport 1']],
    ]);
    expect(l.shared).toBeUndefined();
    expect(evidence('NO: V SPORT 1', l.broadcasters, l.shared, 'no')).toBe('listed');
  });

  it('sees the same match listed the other way round, and the same channel spelled differently', async () => {
    const swapped = await listing([
      ['Millwall', 'Swansea City', '2026-12-26T15:00:00Z', ['V Sport 1']],
      ['Swansea City', 'Millwall', '2026-12-26T15:00:00Z', ['V Sport 1']],
    ]);
    expect(swapped.shared).toBeUndefined();
    const spelled = await listing([
      ['Millwall', 'Swansea City', '2026-12-26T15:00:00Z', ['V sport 1 NO']],
      ['Watford', 'Stoke City', '2026-12-26T15:30:00Z', ['V  Sport 1']],
    ]);
    expect(evidence('NO: V SPORT 1', spelled.broadcasters, spelled.shared, 'no')).toBe('family');
  });

  it('a stream of another match does not take the TV channel of the same name', async () => {
    const l = await listing([
      ['Millwall', 'Swansea City', '2026-12-26T15:00:00Z', ['Sky Sports+ HD', 'Sky Sports+']],
      ['Watford', 'Stoke City', '2026-12-26T15:00:00Z', ['Sky Sports+']],
    ]);
    expect(evidence('UK: SKY SPORTS+ HD', l.broadcasters, l.shared)).toBe('listed');
  });
});
