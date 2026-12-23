import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { parseFotmobTvGuide, findListedMatch, type EventListing } from '../tvListings';
import { rankCandidates, programsInMatchWindow, namesAFixture } from '../streamRanking';
import { mergeBroadcasterTables, normaliseChannelName, channelNameForms } from '../broadcasters';
import { syntheticCandidates } from './fixtures/syntheticLineup';

const FIX = join(__dirname, 'fixtures');
const NO = parseFotmobTvGuide(readFileSync(join(FIX, 'fotmob-tv-no-2026-12-26.html'), 'utf-8'));
const GB = parseFotmobTvGuide(readFileSync(join(FIX, 'fotmob-tv-gb-2026-12-26.html'), 'utf-8'));
const ESPN = JSON.parse(readFileSync(join(FIX, 'espn-eng.1-2026-12-26.json'), 'utf-8'));
const tables = mergeBroadcasterTables(null);

function fixture(homeName: string) {
  const e = ESPN.events.find((x: any) => x.competitions[0].competitors.some((c: any) => c.homeAway === 'home' && c.team.displayName === homeName));
  const c = e.competitions[0].competitors;
  return {
    start: Date.parse(e.date),
    home: c.find((x: any) => x.homeAway === 'home').team.displayName,
    away: c.find((x: any) => x.homeAway === 'away').team.displayName,
    leagueId: 'soccer-eng.1',
  };
}

function listingsFor(ev: ReturnType<typeof fixture>): EventListing[] {
  const out: EventListing[] = [];
  const no = findListedMatch(NO, ev);
  if (no) out.push({ country: 'no', broadcasters: no.broadcasters });
  const gb = findListedMatch(GB, ev);
  if (gb) out.push({ country: 'gb', broadcasters: gb.broadcasters });
  return out;
}

const top = (homeName: string, n = 4, withListings = true) => {
  const ev = fixture(homeName);
  return rankCandidates(syntheticCandidates(), ev, withListings ? listingsFor(ev) : [], tables)
    .slice(0, n)
    .map((c) => `${c.name} | ${c.matchReason}`);
};

describe('channel name normalisation', () => {
  it('strips region prefixes and quality suffixes', () => {
    for (const raw of ['NO| V SPORT PREMIER LEAGUE 1 FHD', 'NO: V sport Premier League 1', '|NO| V Sport Premier League 1 HD', '[NO] V Sport Premier League 1 ᴴᴰ', 'V sport Premier League 1 NO']) {
      expect(normaliseChannelName(raw)).toEqual({ base: 'v sport premier league 1', regions: ['no'] });
    }
    expect(normaliseChannelName('UK: Sky Sports Main Event UHD')).toEqual({ base: 'sky sports main event', regions: ['gb'] });
    expect(normaliseChannelName('TV 2 Play (NO)')).toEqual({ base: 'tv 2 play', regions: ['no'] });
    expect(normaliseChannelName('ITV-1 HD').base).toBe('itv 1');
  });

  it('accepts the short PL form of listed channel names', () => {
    expect(channelNameForms('v sport premier league 1')).toContain('v sport pl 1');
  });
});

describe('26 Dec 2026 round on a realistic line-up', () => {
  it('Aston Villa v Leeds: NO listed channel first, then the UK listed channel', () => {
    expect(top('Aston Villa', 2)).toEqual([
      'NO| V SPORT PREMIER LEAGUE FHD | TV NO: V sport Premier League',
      'UK: TNT Sports 1 HD | TV GB: TNT Sports 1',
    ]);
  });

  it('Everton v Sunderland (UK 3pm blackout): the NO listing picks PL 1', () => {
    expect(top('Everton', 1)).toEqual(['NO| V SPORT PREMIER LEAGUE 1 HD | TV NO: V sport Premier League 1']);
  });

  it('Ipswich v Brentford: generic EPG title still yields the listed channel', () => {
    expect(top('Ipswich Town', 1)).toEqual(['NO| V SPORT PREMIER LEAGUE 3 HD | TV NO: V sport Premier League 3']);
  });

  it('Hull v Liverpool: "Lørdagsfotball" on the listed NO channel ranks first; other countries\' copies lose the listing', () => {
    const ranked = top('Hull City', 8);
    expect(ranked[0]).toBe('NO| V SPORT PREMIER LEAGUE FHD | TV NO: V sport Premier League');
    expect(ranked.slice(1, 3).sort()).toEqual([
      'UK: Sky Sports Main Event FHD | TV GB: Sky Sports Main Event',
      'UK: Sky Sports Premier League HD | TV GB: Sky Sports Premier League',
    ]);
    const se = ranked.find((r) => r.startsWith('SE:'));
    expect(se).toMatch(/EPG: Hull City - Liverpool/);
    expect(ranked.findIndex((r) => r.startsWith('SE:'))).toBeGreaterThan(2);
    expect(ranked.some((r) => r.startsWith('NO: V Sport Golf'))).toBe(false);
  });

  it('Newcastle v Man City: listing plus EPG short form "Man City"', () => {
    const ranked = top('Newcastle United', 3);
    expect(ranked[0]).toBe('NO| V SPORT PREMIER LEAGUE FHD | TV NO: V sport Premier League');
    expect(ranked.slice(1).every((r) => r.startsWith('UK: Sky Sports'))).toBe(true);
  });

  it('without listings (FotMob down) the default rights holders and EPG still find the match', () => {
    const ranked = top('Hull City', 6, false);
    expect(ranked.some((r) => r.startsWith('NO| V SPORT PREMIER LEAGUE FHD | Rights NO: Viaplay'))).toBe(true);
    expect(ranked.some((r) => r.startsWith('UK: Sky Sports Premier League HD | EPG:'))).toBe(true);
  });

  it('keeps an event channel that names both teams', () => {
    const ev = fixture('Ipswich Town');
    const ranked = rankCandidates(syntheticCandidates(), ev, [], tables);
    expect(ranked.find((r) => r.name.startsWith('EPL 05'))?.matchReason).toBe('Channel name');
  });

  it('respects a user country order (GB before NO)', () => {
    const ev = fixture('Aston Villa');
    const gbFirst = mergeBroadcasterTables({ countries: ['gb', 'no'] });
    expect(rankCandidates(syntheticCandidates(), ev, listingsFor(ev), gbFirst)[0].name).toBe('UK: TNT Sports 1 HD');
  });
});

describe('namesAFixture', () => {
  it('tells a named match from a generic football title', () => {
    expect(namesAFixture('Championship: Blackburn - Birmingham')).toBe(true);
    expect(namesAFixture('Arsenal v Chelsea')).toBe(true);
    expect(namesAFixture('Premier League - Lørdagsfotball')).toBe(false);
    expect(namesAFixture('Lørdagsfotball')).toBe(false);
  });

  it('an exact listed channel showing another match drops below an EPG match', () => {
    const ev = fixture('Hull City');
    const cands = syntheticCandidates().map((c) => c.channel.name === 'NO| V SPORT PREMIER LEAGUE FHD'
      ? { ...c, programs: [{ title: 'Championship: Blackburn - Birmingham', start: ev.start, end: ev.start + 7200000 }] }
      : c);
    const ranked = rankCandidates(cands, ev, listingsFor(ev), tables);
    const i = ranked.findIndex((r) => r.name === 'NO| V SPORT PREMIER LEAGUE FHD');
    expect(ranked[i].matchReason).toMatch(/EPG differs/);
    expect(i).toBeGreaterThan(ranked.findIndex((r) => r.name.startsWith('SE:')));
  });
});

describe('programsInMatchWindow', () => {
  it('needs 30 minutes of overlap with the match', () => {
    const ko = Date.parse('2026-12-26T17:30:00Z');
    const p = (s: string, e: string) => ({ title: 'x', start: Date.parse(`2026-12-26T${s}:00Z`), end: Date.parse(`2026-12-26T${e}:00Z`) });
    expect(programsInMatchWindow([p('15:00', '17:45')], ko)).toHaveLength(0);
    expect(programsInMatchWindow([p('15:00', '18:00')], ko)).toHaveLength(1);
    expect(programsInMatchWindow([p('19:00', '21:00')], ko)).toHaveLength(0);
  });
});
