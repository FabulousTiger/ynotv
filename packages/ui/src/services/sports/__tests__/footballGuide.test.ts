import { describe, it, expect, beforeEach, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  normaliseGuideId,
  guideChannelFor,
  parseVirginSegment,
  parseAllenteDay,
  isLiveAiring,
  chunksFor,
  guideProgrammesForFixture,
  footballGuideMatches,
  clearFootballGuideCache,
  GUIDE_FETCH_TIMEOUT_MS,
} from '../footballGuide';

// Real responses saved 2026-12-24 for 26 Dec 2026, trimmed to the sports channels:
// Virgin Media EPG segments 06/12/18 UTC, Allente NO/SE/DK day files.
const FIX = join(__dirname, 'fixtures');
const read = (f: string) => readFileSync(join(FIX, f), 'utf-8');

function fixtureFetcher(calls: string[] = []) {
  return async (url: string): Promise<string | null> => {
    calls.push(url);
    const virgin = /segments\/(\d{10})0000$/.exec(url);
    const allente = /allente\.(no|se|dk)\/api\/epg\/refetch-epg-data\?Start=(\d{4}-\d\d-\d\d)$/.exec(url);
    const file = virgin ? `virgin-${virgin[1]}.json` : allente ? `allente-${allente[1]}-${allente[2]}.json` : '';
    return file && existsSync(join(FIX, file)) ? read(file) : null;
  };
}

const HULL_LIVERPOOL = { start: Date.parse('2026-12-26T17:30:00Z'), home: 'Hull City', away: 'Liverpool', homeShort: 'Hull' };
const IPSWICH_BRENTFORD = { start: Date.parse('2026-12-26T15:00:00Z'), home: 'Ipswich Town', away: 'Brentford', homeShort: 'Ipswich' };
const SHEFF_BORO = { start: Date.parse('2026-12-26T12:30:00Z'), home: 'Sheffield United', away: 'Middlesbrough' };
const NOW = Date.parse('2026-12-24T02:00:00Z');

beforeEach(() => clearFootballGuideCache());

describe('normaliseGuideId', () => {
  it('ignores case, @HD and the sports/sport and premiere/premier spellings providers mix', () => {
    expect(normaliseGuideId('SkySportsMainEvent.uk@HD')).toBe(normaliseGuideId('skysportsmainevent.uk'));
    expect(normaliseGuideId('tntsport1.uk')).toBe(normaliseGuideId('TNTSports1.uk'));
    expect(normaliseGuideId('skysportspremiereleague.uk')).toBe(normaliseGuideId('SkySportsPremierLeague.uk'));
    expect(normaliseGuideId('VsportUltraHD.no')).toBe(normaliseGuideId('vsportultra.no'));
    expect(normaliseGuideId('skysport1.nz')).not.toBe(normaliseGuideId('skysports1.uk'));
    expect(normaliseGuideId('')).toBe('');
  });
});

describe('guideChannelFor', () => {
  it('maps by guide id first', () => {
    expect(guideChannelFor({ stream_id: '1', name: 'whatever', epg_channel_id: 'SkySportsMainEvent.uk' })).toMatchObject({ by: 'guide-id', def: { source: 'virgin', siteId: '1520' } });
    expect(guideChannelFor({ stream_id: '2', name: 'UK: TNT SPORT 1 [ᴿᴬᵂ]', epg_channel_id: 'tntsport1.uk' })?.def.siteId).toBe('1744');
  });

  it('falls back to the name when it names the country', () => {
    expect(guideChannelFor({ stream_id: '3', name: 'UK: SKY SPORT PLUS [ᴿᴬᵂ]', epg_channel_id: '' })).toMatchObject({ by: 'name', def: { siteId: '1922' } });
    expect(guideChannelFor({ stream_id: '4', name: 'NO: V SPORT 1 HD' })?.def.source).toBe('allente-no');
    expect(guideChannelFor({ stream_id: '5', name: 'SE: V SPORT 1 HD' })?.def.source).toBe('allente-se');
    // Same name in two countries and no country in the label: no guess.
    expect(guideChannelFor({ stream_id: '6', name: 'V SPORT 1 HD' })).toBeNull();
    expect(guideChannelFor({ stream_id: '7', name: 'NZ: SKY SPORT 1 [ᴿᴬᵂ]', epg_channel_id: 'skysport1.nz' })).toBeNull();
    // "PL:" is not read as a country, the guide id says Poland.
    expect(guideChannelFor({ stream_id: '8', name: 'PL: EUROSPORT 1 [ᴿᴬᵂ]', epg_channel_id: 'eurosport1.pl' })).toBeNull();
    expect(guideChannelFor({ stream_id: '10', name: 'V SPORT+ [ᴴᴰ]', epg_channel_id: 'vsportplus.fi' })).toBeNull();
    expect(guideChannelFor({ stream_id: '11', name: '4K: V SPORT+ [ᵁᴴᴰ ³⁸⁴⁰ᴾ]' })?.def.source).toBe('allente-no');
    expect(guideChannelFor({ stream_id: '9', name: '4K: SKY SPORTS MAIN EVENTS [ᵁᴴᴰ ³⁸⁴⁰ᴾ]', categoryName: '4K| VISTA ᵁᴴᴰ ³⁸⁴⁰ᴾ' })?.def.siteId).toBe('1520');
  });

  it('reads the provider spellings V SPORT PL, V FOTBOLL, TV2 and TV2 SPORT PREMIUM 1', () => {
    expect(guideChannelFor({ stream_id: 'a', name: 'NOR| V Sport PL FHD' })?.def.siteId).toBe('10106');
    expect(guideChannelFor({ stream_id: 'b', name: 'NOR| V Sport PL 1 FHD' })?.def.siteId).toBe('10107');
    expect(guideChannelFor({ stream_id: 'c', name: 'SWE| V Fotboll HD', epg_channel_id: 'ViasatFotboll.se' })?.def.siteId).toBe('50056');
    expect(guideChannelFor({ stream_id: 'd', name: 'SE: V Fotboll [ᴴᴰ]' })?.def.siteId).toBe('50056');
    expect(guideChannelFor({ stream_id: 'e', name: 'NO: TV2 SPORT PREMIUM 1' })?.def.siteId).toBe('10029');
    expect(guideChannelFor({ stream_id: 'f', name: 'NO: TV2 SPORT 1' })?.def.siteId).toBe('10099');
  });

  it('keeps V SPORT 1 LIVE apart from V SPORT 1', () => {
    expect(guideChannelFor({ stream_id: 'g', name: 'NO: V SPORT 1 LIVE' })?.def.siteId).toBe('50125');
  });

  it('trusts the name when the guide id names another guide channel', () => {
    expect(guideChannelFor({ stream_id: 'h', name: 'NO: TV2 SPORT PREMIUM', epg_channel_id: 'tv2sport1.no' })).toMatchObject({ by: 'name', def: { siteId: '10029' } });
    expect(guideChannelFor({ stream_id: 'i', name: 'NO: V SPORT 1 [ᴴᴰ]', epg_channel_id: 'vsportlive1.no' })?.def.siteId).toBe('50047');
    // A name the guide does not know keeps the id.
    expect(guideChannelFor({ stream_id: 'j', name: 'whatever', epg_channel_id: 'tv2sport1.no' })).toMatchObject({ by: 'guide-id', def: { siteId: '10099' } });
  });
});

describe('Nordic football channels', () => {
  const siteOf = (name: string, epg_channel_id?: string) => {
    const def = guideChannelFor({ stream_id: name, name, epg_channel_id })?.def;
    return def && `${def.source}:${def.siteId}`;
  };

  it('knows TV3+, TV3 Max, See, V Sport Ultra, V Sport Live and TV4 Fotboll', () => {
    expect(siteOf('NO: TV 3 +')).toBe('allente-no:50045');
    expect(siteOf('DK: TV3+ HD')).toBe('allente-dk:30032');
    expect(siteOf('DK: VIAPLAY TV3 MAX')).toBe('allente-dk:30050');
    expect(siteOf('DK: SEE HD')).toBe('allente-dk:30056');
    expect(siteOf('DK: VIAPLAY SPORT NEWS')).toBe('allente-dk:30057');
    expect(siteOf('SE: V SPORT ULTRA')).toBe('allente-se:50105');
    expect(siteOf('SE: V SPORT LIVE 3')).toBe('allente-se:50127');
    expect(siteOf('DK: V SPORT LIVE 5')).toBe('allente-dk:50129');
    expect(siteOf('SE: TV4 FOTBOLL')).toBe('allente-se:50060');
  });

  it('maps a feed shared by the Nordic countries without a country in the name, unless the guide id is foreign', () => {
    expect(siteOf('V SPORT ULTRA')).toBe('allente-no:50105');
    expect(siteOf('V SPORT ULTRA', 'example.fi')).toBeUndefined();
    expect(siteOf('TV3 PLUS')).toBeUndefined(); // two different channels
  });

  it('takes the everyday word "SEE" as the Danish station only with a Danish label', () => {
    expect(siteOf('VIP: SEE HD')).toBeUndefined();
    expect(siteOf('VIP: SEE HD', 'See.dk')).toBe('allente-dk:30056');
  });

  it('a title naming only the competition or one team is no match', async () => {
    const day = (title: string) => async (url: string) => (url.includes('allente.se') && url.endsWith('2026-12-26')
      ? JSON.stringify({ channels: [{ id: '50060', programs: [{ title, eventStart: '2026-12-26T12:15:00Z', eventEnd: '2026-12-26T14:30:00Z' }] }] })
      : '{}');
    const owned = [{ stream_id: 'x', name: 'SE: TV4 FOTBOLL' }];
    for (const [title, n] of [['EFL Championship', 0], ['Fotboll: Championship', 0], ['Championship: Sheffield United', 0], ['Championship: Sheffield United - Middlesbrough', 1]] as const) {
      clearFootballGuideCache();
      expect(await footballGuideMatches(SHEFF_BORO, owned, { fetcher: day(title), now: NOW })).toHaveLength(n);
    }
  });
});

describe('parsers', () => {
  it('reads Virgin segments with the episode name and the live flag', () => {
    const progs = parseVirginSegment(read('virgin-2026122618.json'));
    const me = progs.filter((p) => p.siteId === '1520');
    expect(me[0]).toMatchObject({ title: 'Live: Saturday Night Football: Hull City v Liverpool', sourceLive: true, start: Date.parse('2026-12-26T17:00:00Z') });
    expect(progs.find((p) => p.title.includes('Ipswich Town v Brentford'))?.sourceLive).toBe(false);
  });

  it('reads Allente days and keeps only the guide channels', () => {
    const progs = parseAllenteDay(read('allente-no-2026-12-26.json'), 'allente-no');
    expect(progs.some((p) => p.siteId === '10106' && p.title === 'Premier League: Hull - Liverpool')).toBe(true);
    expect(parseAllenteDay('{"channels":[{"id":"999","programs":[{"title":"x","eventStart":"2026-12-26T00:00:00Z","eventEnd":"2026-12-26T01:00:00Z"}]}]}', 'allente-no')).toEqual([]);
  });

  it('throws on broken JSON (the loader turns that into a silent failure)', () => {
    expect(() => parseVirginSegment('{oops')).toThrow();
  });
});

describe('isLiveAiring', () => {
  const k = HULL_LIVERPOOL.start;
  const p = (title: string, startMin: number, lenMin: number, sourceLive?: boolean) =>
    ({ siteId: 'x', title, start: k + startMin * 60000, stop: k + (startMin + lenMin) * 60000, sourceLive });
  it('is on air at kick-off and runs into the match', () => {
    expect(isLiveAiring(p('Premier League: Hull - Liverpool', -5, 125), k)).toBe(true);
    expect(isLiveAiring(p('Live: Saturday Night Football: Hull City v Liverpool', -30, 165, true), k)).toBe(true);
  });
  it('rejects replays, highlights, studio shows and the source saying not live', () => {
    expect(isLiveAiring(p('Premier League: Hull - Liverpool', 240, 120), k)).toBe(false);
    expect(isLiveAiring(p('Premier League After-Studio: Studio før Hull - Liverpool', -25, 25), k)).toBe(false);
    expect(isLiveAiring(p('Highlights: Hull v Liverpool', -5, 125), k)).toBe(false);
    expect(isLiveAiring(p('Premier League: Hull City v Liverpool', -5, 125, false), k)).toBe(false);
  });
});

describe('chunksFor', () => {
  it('asks for the six-hour Virgin segments and the UTC Allente days that cover the window', () => {
    const v = chunksFor('virgin', Date.parse('2026-12-26T14:30:00Z'), Date.parse('2026-12-27T05:30:00Z')).map((c) => c.key);
    expect(v).toEqual(['virgin:20261226120000', 'virgin:20261226180000', 'virgin:20261227000000']);
    const a = chunksFor('allente-no', Date.parse('2026-12-26T14:30:00Z'), Date.parse('2026-12-27T05:30:00Z'));
    expect(a.map((c) => c.url)).toEqual([
      'https://www.allente.no/api/epg/refetch-epg-data?Start=2026-12-26',
      'https://www.allente.no/api/epg/refetch-epg-data?Start=2026-12-27',
    ]);
  });
});

describe('guideProgrammesForFixture (real 26 Dec data)', () => {
  it('finds Hull v Liverpool live on Sky Sports Main Event, Sky Sports PL and V sport Premier League', async () => {
    const hits = await guideProgrammesForFixture(HULL_LIVERPOOL, { fetcher: fixtureFetcher(), now: NOW });
    const live = hits.filter((h) => h.live).map((h) => `${h.def.source}:${h.def.siteId}`);
    expect(live).toEqual(expect.arrayContaining(['virgin:1520', 'virgin:1787', 'allente-no:10106']));
    // The pre-match studio on V sport Premier League names both teams but is not the match.
    const studio = hits.find((h) => h.programme.title.startsWith('Premier League After-Studio'));
    expect(studio?.live).toBe(false);
  });

  it('marks the later Ipswich v Brentford airing on Sky Sports PL as a replay', async () => {
    const hits = await guideProgrammesForFixture(IPSWICH_BRENTFORD, { fetcher: fixtureFetcher(), now: NOW });
    const skyPl = hits.filter((h) => h.def.siteId === '1787');
    expect(skyPl.length).toBeGreaterThan(0);
    expect(skyPl.every((h) => !h.live)).toBe(true);
  });

  it('keeps the live Championship match and drops the evening repeat on V sport 1', async () => {
    const hits = await guideProgrammesForFixture(SHEFF_BORO, { fetcher: fixtureFetcher(), now: NOW });
    const vsport1 = hits.filter((h) => h.def.siteId === '50047');
    expect(vsport1.map((h) => h.live)).toEqual([true, false]);
    expect(hits.some((h) => h.def.siteId === '1520' && h.live)).toBe(true);
  });
});

describe('footballGuideMatches', () => {
  const channels = [
    { stream_id: 'a', name: 'UK: SKY SPORT MAIN EVENT [ᴿᴬᵂ]', epg_channel_id: 'skysportsmainevent.uk' },
    { stream_id: 'b', name: 'NO: V SPORT PREMIER LEAGUE [ᴴᴰ]', epg_channel_id: 'VSportPremierLeague.no' },
    { stream_id: 'c', name: 'UK: SKY SPORT PLUS [ᴿᴬᵂ]', epg_channel_id: '' },
    { stream_id: 'd', name: 'US: ESPN', epg_channel_id: 'espn.us' },
  ];

  it('returns configured channels with title, start, stop, source and live flag', async () => {
    const out = await footballGuideMatches(HULL_LIVERPOOL, channels, { fetcher: fixtureFetcher(), now: NOW });
    const a = out.find((m) => m.stream_id === 'a' && m.live);
    expect(a).toMatchObject({
      source: 'virgin', matchedBy: 'guide-id', guideId: 'skysportmainevent.uk',
      title: 'Live: Saturday Night Football: Hull City v Liverpool',
      start: Date.parse('2026-12-26T17:00:00Z'),
    });
    expect(a!.stop).toBeGreaterThan(HULL_LIVERPOOL.start + 90 * 60000);
    expect(out.find((m) => m.stream_id === 'b' && m.live)?.source).toBe('allente-no');
    expect(out.some((m) => m.stream_id === 'd')).toBe(false);
    expect(out[0].live).toBe(true);
  });

  it('only asks the sources of configured channels, and caches them', async () => {
    const calls: string[] = [];
    const only = [channels[0]];
    await footballGuideMatches(HULL_LIVERPOOL, only, { fetcher: fixtureFetcher(calls), now: NOW });
    expect(calls.every((u) => u.includes('virginmedia'))).toBe(true);
    const n = calls.length;
    await footballGuideMatches(HULL_LIVERPOOL, only, { fetcher: fixtureFetcher(calls), now: NOW + 60000 });
    expect(calls.length).toBe(n);
  });

  it('keeps going when one source fails, and never throws', async () => {
    const base = fixtureFetcher();
    const noVirgin = async (url: string) => (url.includes('virginmedia') ? null : base(url));
    const out = await footballGuideMatches(HULL_LIVERPOOL, channels, { fetcher: noVirgin, now: NOW });
    expect(out.some((m) => m.source === 'allente-no' && m.live)).toBe(true);
    expect(out.some((m) => m.source === 'virgin')).toBe(false);

    clearFootballGuideCache();
    const boom = async () => { throw new Error('network'); };
    expect(await footballGuideMatches(HULL_LIVERPOOL, channels, { fetcher: boom, now: NOW })).toEqual([]);
  });

  it('gives up on a source that does not answer in time', async () => {
    vi.useFakeTimers();
    try {
      const hang = () => new Promise<string | null>(() => {});
      const p = footballGuideMatches(HULL_LIVERPOOL, channels, { fetcher: hang, now: NOW });
      await vi.advanceTimersByTimeAsync(GUIDE_FETCH_TIMEOUT_MS + 10);
      expect(await p).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('returns [] without fetching when there are none of the guide channels', async () => {
    const calls: string[] = [];
    expect(await footballGuideMatches(HULL_LIVERPOOL, [channels[3]], { fetcher: fixtureFetcher(calls), now: NOW })).toEqual([]);
    expect(calls).toEqual([]);
  });
});
