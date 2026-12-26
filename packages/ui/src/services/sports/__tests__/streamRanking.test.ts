import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { parseFotmobTvGuide, findListedMatch, type EventListing } from '../tvListings';
import { rankCandidates, programsInMatchWindow, namesAFixture, withLanguageReserve } from '../streamRanking';
import { mergeBroadcasterTables, normaliseChannelName, channelNameForms, broadcasterForChannel } from '../broadcasters';
import { syntheticCandidates } from './fixtures/syntheticLineup';
import { filterByLanguage } from '../channelLabels';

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
    for (const raw of ['NO| V SPORT PREMIER LEAGUE 1 FHD', 'NO: V sport Premier League 1', '|NO| V Sport Premier League 1 HD', '[NO] V Sport Premier League 1 [ᴴᴰ]', 'V sport Premier League 1 NO']) {
      expect(normaliseChannelName(raw)).toEqual({ base: 'v sport premier league 1', regions: ['no'] });
    }
    expect(normaliseChannelName('UK: Sky Sports Main Event UHD')).toEqual({ base: 'sky sports main event', regions: ['gb'] });
    expect(normaliseChannelName('TV 2 Play (NO)')).toEqual({ base: 'tv 2 play', regions: ['no'] });
    expect(normaliseChannelName('ITV-1 HD').base).toBe('itv 1');
  });

  it('accepts the short PL form of listed channel names', () => {
    expect(channelNameForms('v sport premier league 1')).toContain('v sport pl 1');
  });

  it('maps Swedish and Danish listing names to their channel names', () => {
    expect(channelNameForms('v ultra')).toContain('v sport ultra');
    expect(channelNameForms('viasat ultra')).toContain('v sport ultra');
    expect(channelNameForms('v sport football')).toContain('v fotboll');
  });

  it('picks the broadcaster of the channel\'s own country', () => {
    expect(broadcasterForChannel('v sport 1', tables, ['se'])?.id).toBe('viaplay-se');
    expect(broadcasterForChannel('v sport 1', tables, ['dk'])?.id).toBe('viaplay-dk');
    expect(broadcasterForChannel('v sport 1', tables)?.id).toBe('viaplay-no');
    expect(broadcasterForChannel('tv3 max', tables, ['no'])?.id).toBe('tv3-no');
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

// Typical provider labels that the first version ranked wrongly.
describe('provider label shapes', () => {
  const row = (id: string, name: string, categoryName: string, epg?: string) => ({
    channel: { stream_id: id, name, epg_channel_id: epg, source_id: 'src1', category_ids: ['1'] } as any,
    categoryName,
    programs: [],
  });
  const ev = fixture('Everton');
  const listings: EventListing[] = [{ country: 'no', broadcasters: ['Viaplay NO', 'V sport Premier League 1 NO'] }];

  it('a channel named after the match counts as such on a listed broadcaster too, above its other channels and the club channels', () => {
    const hull = fixture('Hull City');
    const ranked = rankCandidates([
      row('fam', 'NO: VIAPLAY 7', 'NO| Example'),
      row('club', 'EPL: HULL CITY', 'UK| Example'),
      row('named', 'NO: VIAPLAY 4 | Hull City vs Liverpool', 'NO| Example'),
      { ...row('epg', 'NO: VIAPLAY 5', 'NO| Example'), programs: [{ title: 'Hull City - Liverpool', start: hull.start, end: hull.start + 7200000 }] },
    ], hull, [{ country: 'no', broadcasters: ['Viaplay NO'] }], tables);
    expect(ranked.map((r) => [r.stream_id, r.evidence])).toEqual([['epg', 'epg'], ['named', 'name'], ['club', 'club'], ['fam', 'family']]);
    expect(ranked[0].matchScore).toBeGreaterThanOrEqual(950);
    expect(withLanguageReserve(ranked, 1).find((r) => r.stream_id === 'named')?.languageReserve).toBeUndefined();
  });

  it('rejects the undated return fixture with any dash, and goals shows', () => {
    const hull = fixture('Hull City');
    for (const name of ['SVC 09: Liverpool-Hull City', 'SVC 09: Liverpool — Hull City', 'SVC 09: Liverpool—Hull City',
      'EPL 01: Goals Show - Hull City, Liverpool, Everton 26/12', 'EPL 01: Multiview Hull City, Liverpool 26/12']) {
      expect(rankCandidates([row('x', name, 'UK| Example')], hull, [], tables), name).toEqual([]);
    }
    for (const name of ['SVC 09: Hull City-Liverpool', 'SVC 09: Hull City — Liverpool']) {
      expect(rankCandidates([row('x', name, 'UK| Example')], hull, [], tables)[0]?.evidence, name).toBe('name');
    }
  });

  it('keeps separators, empty event slots, other countries\' slots and kids channels out', () => {
    const ranked = rankCandidates([
      row('a', '##### NORDIC PPV #####', 'NO| Arena Nordic PPV'),
      row('b', ':Viaplay NL  86', 'NL| Arena Nordic PPV'),
      row('c', 'FL: V SPORT FOOTBALL [ᴿᴬᵂ]', '8K| ARENA LIVE ⁸ᴷ', 'vsportfootball.fi'),
      row('d', 'NO: V GOLF [ᴴᴰ]', 'NO| NORWAY Extra ᴴᴰ/ᴿᴬᵂ'),
      row('e', 'NO: V SPORT PREMIER LEAGUE 1 [ᴿᴬᵂ]', 'NO| NORWAY Extra ᴴᴰ/ᴿᴬᵂ'),
      row('f', 'NO: V SPORT GOLF [ⱽᴵᴾ]', 'NO| NORWAY Extra ⱽᴵᴾ'),
    ], ev, listings, tables);
    expect(ranked.map((r) => r.stream_id)).toEqual(['e']);
    expect(ranked[0]).toMatchObject({ language: 'no', region: 'no', matchReason: 'TV NO: V sport Premier League 1' });
  });

  it('gives a channel with no country the one its station has elsewhere in the list', () => {
    const cand = { ...row('u', 'ZEBRA SPORT 7 UHD', '4K| UHD 3840P'), guideTitle: 'Everton v Sunderland' };
    const stations = new Map([['zebra sport 7', 'dk']]);
    expect(rankCandidates([cand], ev, [], tables)[0]).toMatchObject({ language: undefined, region: undefined });
    expect(rankCandidates([cand], ev, [], tables, stations)[0]).toMatchObject({ language: 'da', region: 'dk' });
  });

  it('takes an untagged broadcaster channel\'s country from its station before the broadcaster\'s home country', () => {
    const listed = [{ country: 'no', broadcasters: ['V Sport 1'] }, { country: 'se', broadcasters: ['V Sport 1'] }];
    const fhd = { ...row('v', 'V SPORT 1 FHD', '4K| UHD 3840P'), guideTitle: 'Everton v Sunderland' };
    const ranked = rankCandidates([fhd], ev, listed, tables, new Map([['v sport 1', 'se']]));
    expect(ranked[0]).toMatchObject({ language: 'sv', region: 'se' });
    expect(filterByLanguage(ranked, ['scandinavian']).map((r) => r.stream_id)).toEqual(['v']);
    const plus = rankCandidates([{ ...row('p', 'V SPORT+ UHD', '4K| UHD 3840P'), guideTitle: 'Everton v Sunderland' }], ev, listed, tables);
    expect(plus[0]).toMatchObject({ language: 'nordic', region: undefined });
    expect(filterByLanguage(plus, ['scandinavian']).map((r) => r.stream_id)).toEqual(['p']);
  });

  it('shows one row per channel, best quality first, and counts the copies', () => {
    const ranked = rankCandidates([
      row('1', 'UK: TNT Sports 1 [SD]', 'UK| Arena SD'),
      row('2', 'UK: TNT Sports 1 HEVC [4K]', 'UK| Arena ʰᵉᵛᶜ'),
      row('3', 'UK: TNT SPORTS 1 [ᴴᴰ ◉]', 'UK| Arena ᴴᴰ'),
      row('4', 'VIP: Tnt Sports 1 [ᴿᴬᵂ ⁵⁰ FPS]', 'UK| Vista TNT SPORT ᴿᴬᵂ ⱽᴵᴾ', 'TNTSport1.uk'),
      row('5', 'UK: TNT SPORTS 2 [ᴴᴰ ◉]', 'UK| Arena ᴴᴰ'),
    ], fixture('Aston Villa'), [{ country: 'gb', broadcasters: ['TNT Sports 1'] }], tables);
    expect(ranked.map((r) => `${r.stream_id} ${r.variantCount ?? 0}`)).toEqual(['3 3', '5 0']);
  });

  it('drops an event channel named for another round', () => {
    const cup = { ...fixture('Fulham'), start: Date.parse('2027-01-09T15:00:00Z'), leagueId: 'soccer-eng.fa' };
    const ranked = rankCandidates([
      row('old', 'EPL 17: 15:00 Fulham vs Brighton & Hove Albion 26/12', 'UK| Vista PPV EVENT'),
      row('new', 'EPL 17: 15:00 Fulham vs Brighton & Hove Albion 09/01', 'UK| Vista PPV EVENT'),
    ], cup, [], tables);
    expect(ranked.map((r) => r.stream_id)).toEqual(['new']);
  });

  it('puts Swedish and Danish copies after Norway and before the UK on equal evidence', () => {
    const both = (id: string, name: string, cat: string) => ({ ...row(id, name, cat), programs: [{ title: 'Everton - Sunderland', start: ev.start, end: ev.start + 7200000 }] });
    const ranked = rankCandidates([
      both('uk', 'UK: CHANNEL 9', 'UK| Vista Mix'),
      both('dk', 'DK: KANAL 9', 'DK| DENMARK'),
      both('no', 'NO: KANAL 9', 'NO| NORWAY'),
      both('se', 'SE: KANAL 9', 'SE| SWEDEN'),
    ], ev, [], tables);
    expect(ranked.map((r) => r.stream_id)).toEqual(['no', 'dk', 'se', 'uk']);
  });

  it('Swedish and Danish listings name their own channels, between Norway and the UK', () => {
    const hull = fixture('Hull City');
    const listed: EventListing[] = [
      { country: 'no', broadcasters: ['Viaplay NO', 'V sport Premier League NO'] },
      { country: 'se', broadcasters: ['V Sport Premium', 'V Ultra HD', 'Viaplay SE'] },
      { country: 'dk', broadcasters: ['TV3 Max', 'Viasat Ultra HD', 'Viaplay DK'] },
      { country: 'gb', broadcasters: ['Sky Sports Main Event'] },
    ];
    const ranked = rankCandidates([
      row('gb', 'UK: SKY SPORTS MAIN EVENT [ᴴᴰ]', 'UK| Arena ᴴᴰ'),
      row('dkmax', 'DK: TV3 MAX [ᴴᴰ]', 'DK| DENMARK Extra ᴴᴰ/ᴿᴬᵂ', 'tv3max.dk'),
      row('seultra', 'SE: V SPORT ULTRA [ᴴᴰ ◉ *MULTI* ⁵⁰ᶠᵖˢ]', 'SE| SWEDEN Extra ᴴᴰ/ᴿᴬᵂ', 'viasatsportultra.se'),
      row('se1', 'SE: V Sport 1 [ᴴᴰ ◉ *MULTI* ⁵⁰ᶠᵖˢ]', 'SE| SWEDEN Extra ᴴᴰ/ᴿᴬᵂ', 'viasatsport.se'),
      row('sepremium', 'SE: V Sport Premium [ᴴᴰ ◉ *MULTI* ⁵⁰ᶠᵖˢ]', 'SE| SWEDEN Extra ᴴᴰ/ᴿᴬᵂ', 'viasatsportpremium.se'),
      row('no', 'NO: V SPORT PREMIER LEAGUE [ᴿᴬᵂ]', 'NO| NORWAY Extra ᴴᴰ/ᴿᴬᵂ'),
    ], hull, listed, tables);
    expect(ranked.map((r) => `${r.stream_id} ${r.matchReason} ${r.language}`)).toEqual([
      'no TV NO: V sport Premier League no',
      'sepremium TV SE: V Sport Premium sv',
      'seultra TV SE: V Ultra HD sv',
      'dkmax TV DK: TV3 Max da',
      'gb TV GB: Sky Sports Main Event en',
      'se1 TV SE: Viaplay sv',
    ]);
  });

  it('a channel name listed in two countries counts as listed in each of them', () => {
    const ful = fixture('Fulham');
    const listed: EventListing[] = [
      { country: 'no', broadcasters: ['V Sport 1 NO'] },
      { country: 'se', broadcasters: ['V Sport 1'] },
    ];
    const ranked = rankCandidates([
      row('no1', 'NO: V SPORT 1 [ᴴᴰ]', 'NO| NORWAY Extra ᴴᴰ/ᴿᴬᵂ'),
      row('se1', 'SE: V Sport 1 [ᴴᴰ ◉ *MULTI* ⁵⁰ᶠᵖˢ]', 'SE| SWEDEN Extra ᴴᴰ/ᴿᴬᵂ'),
    ], ful, listed, tables);
    expect(ranked.map((r) => `${r.stream_id} ${r.matchReason}`)).toEqual(['no1 TV NO: V Sport 1', 'se1 TV SE: V Sport 1']);
  });

  it('without listings, Swedish and Danish Viaplay channels carry the Premier League rights', () => {
    const ranked = rankCandidates([
      row('se', 'SE: V Sport 1 [ᴴᴰ ◉ *MULTI* ⁵⁰ᶠᵖˢ]', 'SE| SWEDEN Extra ᴴᴰ/ᴿᴬᵂ'),
      row('dk', 'DK: TV3 MAX [ᴴᴰ]', 'DK| DENMARK Extra ᴴᴰ/ᴿᴬᵂ'),
      row('segolf', 'SE: V SPORT GOLF [ⱽᴵᴾ]', 'SE| SWEDEN Extra ⱽᴵᴾ'),
    ], ev, [], tables);
    expect(ranked.map((r) => `${r.stream_id} ${r.matchReason}`).sort()).toEqual(['dk Rights DK: Viaplay', 'se Rights SE: Viaplay']);
  });

  it('withLanguageReserve keeps a few rows of each language beyond the limit', () => {
    const r = (id: string, language?: string) => ({ stream_id: id, name: id, language } as any);
    const ranked = [r('n1', 'no'), r('n2', 'no'), r('n3', 'no'), r('e1', 'en'), r('x', 'de'), r('s1', 'sv')];
    expect(withLanguageReserve(ranked, 2, 1).map((x) => x.stream_id)).toEqual(['n1', 'n2', 'e1', 's1']);
  });

  it('shows no more than the limit when no language filter is set', () => {
    const mk = (i: number, language: string) => ({ stream_id: String(i), name: `c${i}`, language } as any);
    const ranked = [...Array.from({ length: 20 }, (_, i) => mk(i, 'no')), ...Array.from({ length: 10 }, (_, i) => mk(100 + i, 'en')),
      ...Array.from({ length: 10 }, (_, i) => mk(200 + i, 'sv'))];
    const kept = withLanguageReserve(ranked, 15);
    expect(filterByLanguage(kept, [])).toHaveLength(15);
    // English keeps every row up to 40 (every English-speaking country), other groups 5.
    expect(filterByLanguage(kept, ['en'])).toHaveLength(10);
    expect(filterByLanguage(kept, ['scandinavian'])).toHaveLength(5);
  });

  it('the English reserve lets each family in before one family fills it', () => {
    const mk = (id: string, matchReason: string) => ({ stream_id: id, name: id, language: 'en', matchScore: 520, matchReason } as any);
    const ranked = [mk('n0', 'NO'), ...Array.from({ length: 5 }, (_, i) => mk(`ss${i}`, 'TV ZA: SuperSport')), mk('nbc', 'TV US: NBC')];
    ranked[0].language = 'no';
    expect(withLanguageReserve(ranked, 1, 5, 2).map((x) => x.stream_id)).toEqual(['n0', 'ss0', 'nbc']);
  });
});

describe('English-speaking countries', () => {
  // Real FotMob pages saved 2026-12-23 from /tv-guide/{us,ca,au,nz,ie,za}, trimmed to 26 Dec.
  const page = (c: string) => parseFotmobTvGuide(readFileSync(join(FIX, `fotmob-tv-${c}-2026-12-26.html`), 'utf-8'));
  const EN = Object.fromEntries(['us', 'ca', 'au', 'nz', 'ie', 'za'].map((c) => [c, page(c)]));
  const allListings = (ev: ReturnType<typeof fixture>): EventListing[] => [
    ...listingsFor(ev),
    ...Object.entries(EN).flatMap(([country, m]) => {
      const hit = findListedMatch(m, ev);
      return hit ? [{ country, broadcasters: hit.broadcasters }] : [];
    }),
  ];
  const row = (id: string, name: string, cat: string, epg?: string) => ({ channel: { stream_id: id, name, epg_channel_id: epg ?? null } as any, categoryName: cat, programs: [] });
  const lineup = () => [
    row('vplus', 'NO: V SPORT + [ᴴᴰ ⱽᴵᴾ]', 'NO| NORWAY Extra ⱽᴵᴾ'),
    row('tnt1', 'UK: TNT SPORTS 1 [ᴴᴰ ◉]', 'UK| Arena ᴴᴰ'),
    row('skyme', 'NOW: SKY SPORTS MAIN EVENT [ᴴᴰ]', 'UK| Arena Select SPORT ᴴᴰ/ᴿᴬᵂ'),
    row('usa', 'US: USA NETWORK [HD]', 'US| Arena ᴴᴰ/ᴿᴬᵂ ⁶⁰ᶠᵖˢ', 'USANetwork.us'),
    row('nbcnews', 'US: NBC BOSTON NEWS [ᴿᴬᵂ]', 'US| Vista PEACOCK ᴿᴬᵂ ⁶⁰ᶠᵖˢ'),
    row('nbc', 'US: NBC HD', 'US| Vista NBC ᴴᴰ/ᴿᴬᵂ ⁶⁰ᶠᵖˢ'),
    row('universo', 'AT&T: UNIVERSO [ᴿᴬᵂ]', 'US| Vista AT&T ᴿᴬᵂ ⁶⁰ᶠᵖˢ'),
    row('skynzpl', 'NZ: SKY SPORT PREMIER LEAGUE [ᴿᴬᵂ]', '8K| ARENA LIVE ⁸ᴷ'),
    row('skynz1', 'NZ: SKY SPORT 1 [ᴿᴬᵂ]', 'NZ| Arena Sky Sport ᴿᴬᵂ'),
    row('sspl', 'DSTV: Supersport PL [HD]', 'AFR| ARENA VIP HD/4K', 'SuperSportPL.ng'),
    row('premie', 'IRL: Premier SPORTS 1 [4K] ◉', 'IE| Vista IRELAND HD/4K'),
    row('stan', 'AU (STAN 82) | Aston Villa v Leeds United  Premier League Matchweek 17 2026/2027 (2026-12-26 22:30:50)', 'AU| Arena Pacific PPV'),
  ];

  it('finds the US, NZ, ZA and AU channels for Aston Villa v Leeds United from their listings', () => {
    const ev = fixture('Aston Villa');
    const ranked = rankCandidates(lineup(), ev, allListings(ev), tables);
    const reason = Object.fromEntries(ranked.map((r) => [r.stream_id, r.matchReason]));
    expect(reason.usa).toBe('TV US: USA Network');
    expect(reason.universo).toBe('TV US: Universo');
    expect(reason.skynzpl).toBe('TV NZ: Sky Sports Premier League');
    expect(reason.sspl).toBe('TV ZA: SuperSport Premier League');
    expect(reason.stan).toBe('Channel name');
    expect(reason.tnt1).toBe('TV GB: TNT Sports 1');
    // NBC is not listed for this match, and a news channel never counts as NBC.
    expect(reason.nbc).toBeUndefined();
    expect(reason.nbcnews).toBeUndefined();
    expect(ranked.find((r) => r.stream_id === 'universo')?.language).toBe('es');
  });

  it('keeps Norway, Scandinavia and the UK first without a filter, and puts the strongest English evidence first with it', () => {
    const ev = fixture('Aston Villa');
    const kept = withLanguageReserve(rankCandidates(lineup(), ev, allListings(ev), tables), 2);
    // No filter: the user's countries first, even a Norwegian "other Viaplay channel" above a US listing.
    // The limit of 2 does not drop "stan": its name states this very match.
    expect(filterByLanguage(kept, []).map((r) => r.stream_id)).toEqual(['tnt1', 'vplus', 'stan']);
    const english = filterByLanguage(kept, ['en']).map((r) => r.stream_id);
    expect(english[0]).toBe('tnt1');
    expect(english.slice(1, 4).sort()).toEqual(['skynzpl', 'sspl', 'usa']);
    expect(english.indexOf('usa')).toBeLessThan(english.indexOf('stan'));
    expect(english).not.toContain('universo');
  });

  it('uses the default rights holder of an English-speaking country without a listing', () => {
    const ev = fixture('Hull City');
    const ranked = rankCandidates(lineup(), ev, listingsFor(ev), tables);
    const reason = Object.fromEntries(ranked.map((r) => [r.stream_id, r.matchReason]));
    expect(reason.skynz1).toBe('Rights NZ: Sky Sport');
    expect(reason.sspl).toBe('Rights ZA: SuperSport');
    expect(reason.premie).toBe('Rights IE: Premier Sports');
    expect(reason.usa).toBe('Rights US: USA Network');
    expect(reason.nbcnews).toBeUndefined();
  });

  it('a SuperSport motorsport channel is no football channel of the family', () => {
    const ev = fixture('Hull City');
    const ranked = rankCandidates([row('ssmotor', 'DSTV: Supersport MOTORSPORT [HD]', 'AFR| ARENA VIP HD/4K')], ev, listingsFor(ev), tables);
    expect(ranked).toHaveLength(0);
  });

  it('SuperSport PSL, LaLiga, Play and Blitz channels are not other channels of a listed SuperSport', () => {
    const ev = fixture('Aston Villa');
    const cands = ['PSL', 'LIGA', 'LA LIGA', 'PLAY 1', 'BLITZ'].map((n, i) => row(`ss${i}`, `DSTV: SUPERSPORT ${n} HD`, 'AFR| ARENA VIP HD/4K'));
    cands.push(row('ssfb', 'DSTV: SUPERSPORT FOOTBALL HD', 'AFR| ARENA VIP HD/4K'));
    const ranked = rankCandidates(cands, ev, [{ country: 'za', broadcasters: ['SuperSport Premier League'] }], tables);
    expect(ranked.map((r) => [r.stream_id, r.matchReason])).toEqual([['ssfb', 'TV ZA: SuperSport']]);
  });

  it('an NHL guide match on a US channel stays above weak Norwegian name hits', () => {
    const start = Date.parse('2026-12-26T15:00:00Z');
    const ev = { start, home: 'Boston Bruins', away: 'New York Rangers', leagueId: 'hockey-nhl' };
    const cands = [
      { ...row('us-epg', 'US: ESPN [HD]', 'US| Vista SPORT'), programs: [{ title: 'NHL Hockey: New York Rangers at Boston Bruins', start: start - 600_000, end: start + 7_200_000 }] },
      ...Array.from({ length: 16 }, (_, i) => ({ ...row(`no${i}`, `NO: TV ${i} HD`, 'NO| NORWAY'), legacyHit: true })),
    ];
    const kept = filterByLanguage(withLanguageReserve(rankCandidates(cands, ev, [], tables), 15), []);
    expect(kept[0]?.stream_id).toBe('us-epg');
  });

  it('reads country suffixes of the new listing names', () => {
    expect(normaliseChannelName('Premier Sports 1 ROI')).toEqual({ base: 'premier sports 1', regions: ['ie'] });
    expect(normaliseChannelName('DAZN Canada')).toEqual({ base: 'dazn', regions: ['ca'] });
    expect(normaliseChannelName('Sky Sport 3 NZ')).toEqual({ base: 'sky sport 3', regions: ['nz'] });
    expect(channelNameForms('sky sports premier league')).toContain('sky sport premier league');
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
