// Label shapes taken from a real provider list (names only): superscript quality tags,
// service prefixes, separator rows, empty event slots and event channels with dates.
import { describe, it, expect } from 'vitest';
import {
  parseChannelLabel, datesFitKickoff, channelLanguage, languageGroup, languageTag, filterByLanguage, channelsInLanguages, channelTags,
} from '../channelLabels';
import { broadcasterForChannel, mergeBroadcasterTables } from '../broadcasters';

const p = (name: string, category?: string, epg?: string) => parseChannelLabel(name, category, epg);

describe('parseChannelLabel', () => {
  it('drops superscript quality tags and reads the country prefix', () => {
    expect(p('NO: V SPORT PREMIER LEAGUE 1 ᴿᴬᵂ', 'NO| NORWAY ᴴᴰ/ᴿᴬᵂ')).toMatchObject({ base: 'v sport premier league 1', regions: ['no'], kind: 'live' });
    expect(p('UK: SKY SPORTS + ᴴᴰ ◉', 'UK| SPORT ᴴᴰ')).toMatchObject({ base: 'sky sports plus', regions: ['gb'] });
    expect(p('NO: V SPORT ULTRA ᴿᴬᵂ', 'NO| NORWAY ᴴᴰ/ᴿᴬᵂ').base).toBe('v sport ultra');
    expect(p('UK: SKY SPORTS MAIN EVENTS ᴴᴰ ◉', 'UK| SPORT ᴴᴰ').base).toBe('sky sports main event');
  });

  it('takes the country from the category or EPG id behind a service prefix', () => {
    expect(p('GOLD: V SPORT 1 ᴿᴬᵂ', 'NO| NORWAY ᴳᴼᴸᴰ ᴿᴬᵂ')).toMatchObject({ base: 'v sport 1', regions: ['no'] });
    expect(p('VIP: TNT SPORTS 1 ᴿᴬᵂ ⁵⁰ FPS', 'UK| TNT SPORT ᴿᴬᵂ ⱽᴵᴾ', 'TNTSport1.uk')).toMatchObject({ base: 'tnt sports 1', regions: ['gb'] });
    expect(p('4K: V SPORT ᵁᴴᴰ ³⁸⁴⁰ᴾ', '4K| ᵁᴴᴰ ³⁸⁴⁰ᴾ', 'VSportUltraHD.no')).toMatchObject({ base: 'v sport', regions: ['no'] });
    expect(p('NO V SPORT 1 ᴿᴬᵂ ⱽᴵᴾ', 'NO| NORWAY ⱽᴵᴾ')).toMatchObject({ base: 'v sport 1', regions: ['no'] });
    expect(p('FL: V SPORT FOOTBALL ᴿᴬᵂ', '8K| SPORT ON AIR ⁸ᴷ', 'vsportfootball.fi').regions).toEqual(['fi']);
    expect(p('UK: 1+1 MARATHON', 'UK| UKRAINE HD/4K').regions).toEqual(['ua']);
  });

  it('marks rows that are not channels', () => {
    expect(p('##### NORWAY ⱽᴵᴾ #####', 'NO| NORWAY ⱽᴵᴾ').kind).toBe('separator');
    expect(p(':Viaplay NO  21', 'NO| VIAPLAY PPV ⱽᴵᴾ').kind).toBe('placeholder');
    expect(p('- NO EVENT STREAMING - | 8K EXCLUSIVE | US: VIAPLAY PPV 2', 'US| VIAPLAY NHL PPV').kind).toBe('placeholder');
    expect(p('End | Mansfield - Sheffield United | Carabao Cup Ronde 1 2026 | 2026-08-09', 'NL| VIAPLAY PPV').kind).toBe('ended');
    expect(p('NO: V FILM ACTION ᴴᴰ', 'NO| NORWAY ᴴᴰ/ᴿᴬᵂ').kind).toBe('vod');
    expect(p('UK: ARSENAL V CHELSEA', 'UK| SOCCER REPLAY ᴿᴬᵂ').kind).toBe('vod');
  });

  it('reads event channels and their dates', () => {
    const ev = p('EPL 03: 15:00 Fulham vs Brighton & Hove Albion 26/12', 'UK| PPV EVENT');
    expect(ev.kind).toBe('event');
    expect(ev.dates).toEqual([{ day: 26, month: 12, year: undefined }]);
    expect(p('Danmark vs Nederland @ Dec 18 2:55 PM :Viaplay NO  02', 'NO| VIAPLAY PPV ⱽᴵᴾ').dates).toEqual([{ day: 18, month: 12 }]);
    const au = p('AU (STAN 46) | Coventry City v Brentford  Premier League Matchweek 18 (2026-12-31 06:20:50)', 'AU| STAN PPV');
    expect(au).toMatchObject({ kind: 'event', regions: ['au'] });
  });

  it('ranks quality copies: HD above RAW above UHD above SD; HEVC lower', () => {
    const q = (n: string) => p(n, 'UK| SPORT').quality;
    expect(q('UK: TNT SPORTS 1 ᴴᴰ')).toBeGreaterThan(q('UK: TNT SPORTS 1 ᴿᴬᵂ'));
    expect(q('UK: TNT SPORTS 1 ᴿᴬᵂ')).toBeGreaterThan(q('UK: TNT SPORTS 1 HEVC 4K'));
    expect(q('UK: TNT SPORTS 1 HEVC HD')).toBeLessThan(q('UK: TNT SPORTS 1 ᴴᴰ'));
    expect(q('UK: TNT SPORTS 1 SD')).toBeLessThan(q('UK: TNT SPORTS 1'));
  });
});

describe('datesFitKickoff', () => {
  const ko = Date.parse('2026-12-26T15:00:00Z');
  it('accepts no date or a date within a day, rejects another round', () => {
    expect(datesFitKickoff([], ko)).toBe(true);
    expect(datesFitKickoff([{ day: 26, month: 12 }], ko)).toBe(true);
    expect(datesFitKickoff([{ day: 27, month: 12, year: 2026 }], ko)).toBe(true);
    expect(datesFitKickoff([{ day: 26, month: 12 }], Date.parse('2027-01-09T15:00:00Z'))).toBe(false);
  });

  it('accepts a US month/day name when that reading fits the kick-off', () => {
    const fits = (name: string, cat: string, ko: string) => datesFitKickoff(p(name, cat).dates, Date.parse(ko));
    expect(fits('NFL  | 01 - 1/3 1pm Packers at Lions', 'US| NFL PPV', '2027-01-03T18:00:00Z')).toBe(true);
    expect(fits('NBA | 05 - 1/10 7:30pm Celtics at Knicks', 'US| NBA PPV', '2027-01-11T00:30:00Z')).toBe(true);
    expect(fits('NFL  | 02 - 12/25 1pm Packers at Bears', 'US| NFL PPV', '2026-12-25T18:00:00Z')).toBe(true);
    expect(fits('NFL  | 02 - 12/25 1pm Packers at Bears', 'US| NFL PPV', '2027-01-09T18:00:00Z')).toBe(false);
    expect(fits('EPL 03: 15:00 Fulham vs Brighton 26/12', 'UK| PPV EVENT', '2026-12-26T15:00:00Z')).toBe(true);
    expect(fits('EPL 03: 15:00 Fulham vs Brighton 26/12', 'UK| PPV EVENT', '2027-01-03T15:00:00Z')).toBe(false);
  });
});

describe('language', () => {
  const lang = (name: string, category: string) => channelLanguage(p(name, category), category);
  it('maps prefixes to a language and a filter group', () => {
    expect(lang('NO: TV2 SPORT 1 ᴴᴰ', 'NO| NORWAY ᴴᴰ/ᴿᴬᵂ')).toBe('no');
    expect(lang('SE: V SPORT PREMIER LEAGUE', 'SE| SWEDEN ᴴᴰ/ᴿᴬᵂ')).toBe('sv');
    expect(lang('DK: TV3 SPORT', 'DK| DENMARK ᴴᴰ/ᴿᴬᵂ')).toBe('da');
    for (const [n, c] of [['UK: TNT SPORTS 1', 'UK| SPORT'], ['US: NBC', 'US| NBC'], ['IE: RTE 2', 'IE| IRELAND'], ['AU: OPTUS SPORT', 'AU| AUSTRALIA VIP'], ['CA: TSN 1', 'CA| GENERAL EN']]) {
      expect(lang(n, c)).toBe('en');
    }
    expect(lang('CA: RDS', 'CA| GENERAL FR')).toBe('fr');
    expect(languageGroup('no')).toBe('no');
    expect(languageGroup('sv')).toBe('scandinavian');
    expect(languageGroup('da')).toBe('scandinavian');
    expect(languageGroup('en')).toBe('en');
    expect(languageGroup('de')).toBeUndefined();
    expect(languageTag('sv', 'se')).toBe('SE');
    expect(languageTag('de', 'de')).toBe('DE');
    expect(languageTag(undefined, undefined)).toBeUndefined();
  });

  it('tags every English-speaking source as English', () => {
    const english: [string, string, string?][] = [
      ['NZ: SKY SPORTS NZ PL ᴴᴰ', 'NZ| SKY SPORTS ᴴᴰ'],
      ['AU (STAN 02) | Aston Villa v Leeds United  Premier League Matchweek 17 2026/2027 (2026-12-26 22:30:50)', 'AU| STAN PPV'],
      ['IRL: PREMIER SPORTS 1 4K ◉', 'IE| IRELAND HD/4K'],
      ['CA EN: SPORTSNET ONE HD', 'CA| SPORTS EN', 'SportsnetOne.ca'],
      ['CA: FUBO PPV SPORTS 1 ᴿᴬᵂ', 'CA| FUBO PPV ᴿᴬᵂ'],
      ['US: USA NETWORK HD', 'US| SPORT ᴴᴰ/ᴿᴬᵂ ⁶⁰ᶠᵖˢ', 'USANetwork.us'],
      ['RK: FUBO SPORTS NETWORK ᴿᴬᵂ', 'US| ROKU ᴿᴬᵂ ⁶⁰ᶠᵖˢ'],
      ['DSTV: SUPERSPORT PL HD', 'AFR| DSTV VIP HD/4K'],
      ['8K: beIN SP⚽RTS 1 ENGLISH ᴴᴰ ◉', 'AR| BEIN SPORTS ⁸ᴷ & ᴴᴰ ⚽'],
      ['SG: HUB PREMIER 1 ᴿᴬᵂ', '8K| SPORT ON AIR ⁸ᴷ'],
      ['CRB: SPORTSMAX', 'WT| WORLD CRICKET'],
      ['AMP: ESPN', 'CR| CARIBBEAN AMP'],
      ['ENGLISH: UNITE8  SPORT 1', 'ASIA| ENGLISH', 'unite8sport1.in'],
    ];
    for (const [n, c, e] of english) expect([n, channelLanguage(p(n, c, e), c)]).toEqual([n, 'en']);
  });

  it('keeps Spanish and French feeds of English-speaking countries out of English', () => {
    const lang3 = (n: string, c: string) => channelLanguage(p(n, c), c);
    expect(lang3('US: TUDN EXTRA 1 ᴿᴬᵂ', 'US| SPORT ᴴᴰ/ᴿᴬᵂ ⁶⁰ᶠᵖˢ')).toBe('es');
    expect(lang3('AT&T: UNIVERSO ᴿᴬᵂ', 'US| AT&T ᴿᴬᵂ ⁶⁰ᶠᵖˢ')).toBe('es');
    expect(lang3('US: TELEMUNDO ᴴᴰ', 'US| TELEMUNDO NETWORK ᴴᴰ/ᴿᴬᵂ ⁶⁰ᶠᵖˢ')).toBe('es');
    expect(lang3('CA: LOS ANGELES: UNIMÁS 46 KFTR-DT ᴿᴬᵂ', 'US| LATIN UNIMAS ᴿᴬᵂ ⁶⁰ᶠᵖˢ')).toBe('es');
    expect(lang3('TUBI: BEIN SPORTS XTRA EN ESPAÑOL ᴿᴬᵂ', 'US| TUBI ᴿᴬᵂ ⁶⁰ᶠᵖˢ')).toBe('es');
    expect(lang3('CA EN: UNIVISION HD', 'CA| CANADA ᴴᴰ/ᴿᴬᵂ ⁶⁰ᶠᵖˢ')).toBe('es');
    expect(lang3('CA FR: TSN/RDS EXTRA 1', 'CA| SPORTS FR')).toBe('fr');
    expect(lang3('CA: TVA SPORTS 2 HD', 'CA| CANADA ᴴᴰ/ᴿᴬᵂ ⁶⁰ᶠᵖˢ')).toBe('fr');
    expect(lang3('◉: beIN Sp⚽rts 1 HD', 'AR| BEIN SPORTS ◉ ⚽')).toBe('ar');
    expect(lang3('HT: TELE METROPOLE ᴴᴰ', 'CR| HAITI')).toBe('ht');
    expect(languageTag('es', 'us')).toBe('ES');
  });

  it('keeps Albanian, Portuguese, Latin American, Quebec and Hindi channels out of English', () => {
    const lang3 = (n: string, c: string, e?: string) => channelLanguage(p(n, c, e), c);
    expect(lang3('AL: SUPERSPORT 1 HD', 'AL| ALBANIA')).toBe('al');
    expect(lang3('ALB: SUPERSPORT 3', 'ALBANIA')).toBe('al');
    expect(lang3('UGA: SUPERSPORT MAXIMO 1', 'AFR| AFRICA VIP HD/4K')).toBe('pt');
    expect(lang3('DSTV: SUPERSPORT MAXIMO 1', 'AFR| DSTV VIP HD/4K')).toBe('pt');
    expect(lang3('US: Univision23 (WLTV) Miami (A) HS HD', 'US| MIAMI ᴴᴰ/ᴿᴬᵂ ⁶⁰ᶠᵖˢ')).toBe('es');
    expect(lang3('AT&T: TYC SPORTS ᴿᴬᵂ', 'US| AT&T ᴿᴬᵂ ⁶⁰ᶠᵖˢ')).toBe('es');
    expect(lang3('US: GOL TV HD', 'US| SPORT ᴴᴰ/ᴿᴬᵂ ⁶⁰ᶠᵖˢ', 'GolTVEnglish.us')).toBe('es');
    expect(lang3('US: (GT) Yes Network Latin ᴴᴰ', 'US| SPORT ᴴᴰ/ᴿᴬᵂ ⁶⁰ᶠᵖˢ')).toBe('es');
    expect(lang3('CA: CANAL D', 'CA| CANADA ᴴᴰ/ᴿᴬᵂ ⁶⁰ᶠᵖˢ', 'CanalD.ca')).toBe('fr');
    expect(lang3('HINDI: ZEE TV CANADA', 'ASIA| HINDI')).toBe('hi');
    expect(lang3('CA: ZEE TV CANADA', 'CA| CANADA ᴴᴰ/ᴿᴬᵂ ⁶⁰ᶠᵖˢ')).toBe('hi');
    // South Africa's SuperSport stays English.
    expect(lang3('DSTV: SUPERSPORT PREMIER LEAGUE HD', 'AFR| DSTV VIP HD/4K')).toBe('en');
  });

  it('reads "CL:" as Chile, so Chile\'s TNT Sport is not TNT Sports UK', () => {
    const l = p('CL: TNT SPORT ᴿᴬᵂ', '8K| SPORT ON AIR ⁸ᴷ', 'tntsport.cl');
    expect(l.regions).toEqual(['cl']);
    expect(channelLanguage(l, '8K| SPORT ON AIR ⁸ᴷ')).toBe('cl');
    expect(broadcasterForChannel(l.base, mergeBroadcasterTables(), l.regions)).toBeNull();
  });

  it('probe ranking: keeps every channel while languages load, then hints when none match', () => {
    const chans = [{ stream_id: 'a' }, { stream_id: 'b' }];
    expect(channelsInLanguages(chans, null, ['no'])).toEqual({ shown: chans, noneInLanguage: false });
    const langs = new Map([['a', { language: 'en' }], ['b', { language: 'de' }]]);
    expect(channelsInLanguages(chans, langs, ['no'])).toEqual({ shown: [], noneInLanguage: true });
    expect(channelsInLanguages(chans, langs, ['en']).shown.map((c) => c.stream_id)).toEqual(['a']);
    expect(channelsInLanguages(chans, langs, [])).toEqual({ shown: chans, noneInLanguage: false });
    expect(channelsInLanguages([], langs, ['no']).noneInLanguage).toBe(false);
  });

  it('reads a ball standing in for the letter o', () => {
    expect(p('UK: BEIN SP⚽RTS 1 ENGLISH ᴴᴰ ◉', 'UK| SPORT ᴴᴰ').base).toBe('bein sports 1 english');
  });

  it('filters by group; no group keeps everything, unknown included', () => {
    const rows = [{ language: 'no' }, { language: 'sv' }, { language: 'en' }, { language: 'de' }, {}];
    expect(filterByLanguage(rows, [])).toHaveLength(5);
    expect(filterByLanguage(rows, ['no'])).toEqual([{ language: 'no' }]);
    expect(filterByLanguage(rows, ['scandinavian', 'en'])).toEqual([{ language: 'sv' }, { language: 'en' }]);
  });

  it('lets families with the same score take turns, best score first', () => {
    const r = (name: string, matchScore: number, matchReason: string) => ({ name, language: 'en', matchScore, matchReason });
    const rows = [r('ss1', 520, 'ZA'), r('ss2', 520, 'ZA'), r('ss3', 520, 'ZA'), r('nz1', 520, 'NZ'), r('nbc1', 520, 'US'), r('tnt', 1000, 'GB')];
    expect(filterByLanguage(rows, ['en']).map((x) => x.name)).toEqual(['tnt', 'ss1', 'nz1', 'nbc1', 'ss2', 'ss3']);
  });
});

describe('provider prefixes and spellings', () => {
  it('strips a service prefix such as "UK-NOWTV|"', () => {
    expect(p('UK-NOWTV| SKY SPORTS F1 HD')).toMatchObject({ base: 'sky sports f1', regions: ['gb'] });
    expect(p('beIN-SPORTS: MAX 1').base).not.toBe('max 1');
  });

  it('strips "PL-ELEVEN|" when the category confirms Poland', () => {
    expect(p('PL-ELEVEN| Eleven Sports 1', 'PL| SPORTOWE')).toMatchObject({ base: 'eleven sports 1', regions: ['pl'] });
    expect(p('PL-ELEVEN| Eleven Sports 1').base).not.toBe('eleven sports 1');
  });

  it('keeps a brand written with a hyphen, such as "SKY-SPORTS: 1", as the name', () => {
    const sky = p('SKY-SPORTS: 1', 'UK| SPORTS');
    const tnt = p('TNT-SPORTS: 1', 'UK| SPORTS');
    expect(sky.base).not.toBe(tnt.base);
    expect(sky).toMatchObject({ base: 'sky sports 1', regions: ['gb'] });
    expect(tnt).toMatchObject({ base: 'tnt sports 1', regions: ['gb'] });
  });

  it('reads "V SPORT 1 LIVE" as V Sport Live 1, not V Sport 1', () => {
    expect(p('SWE| V SPORT 1 LIVE HD').base).toBe('v sport live 1');
    expect(p('NO: V SPORT 1 HD').base).toBe('v sport 1');
  });

  it('keeps "TV 2 SPORT 1 LIVE" and "TNT SPORT 1 LIVE" as their numbered channel', () => {
    expect(p('NO: TV 2 SPORT 1 LIVE').base).toBe(p('NO: TV 2 SPORT 1').base);
    expect(p('UK: TNT SPORT 1 LIVE').base).toBe(p('UK: TNT SPORT 1').base);
  });

  it('lets an "AT|" category win over an "AUS|" name prefix', () => {
    const l = p('AUS| ORF 1 FHD', 'AT| AUSTRIA');
    expect([l.regions, channelLanguage(l, 'AT| AUSTRIA')]).toEqual([['at'], 'at']);
    expect(p('AUS| FOX SPORTS 503', 'AUS| SPORTS').regions).toEqual(['au']);
  });
});

describe('channel tags when name and category give no country', () => {
  const tag = (name: string, category?: string, epg?: string) => {
    const t = channelTags([{ name, categoryName: category, epgId: epg }])[0];
    return languageTag(t.language, t.region);
  };

  it('reads a country spelled out in the category, a "PL|" category and a country-first EPG id', () => {
    expect(p('TUDN', 'LAT| MEXICO VIP').regions).toEqual(['mx']);
    expect(p('POLSAT SPORT 1', 'PL| SPORTOWE').regions).toEqual(['pl']);
    expect(p('Sky Sports Main Event', '4K| UHD 3840P', 'uk.Sky Sports Main Event').regions).toEqual(['gb']);
    expect(p('Canal X', '4K| UHD 3840P', 'canalx.pl').regions).toEqual(['pl']);
  });

  it('reads "AF:" in an Africa category and a "la." EPG id as regions, not Afghanistan or Laos', () => {
    expect(p('AF: TRACE GOSPEL', 'FR| CANAL+ AFRICA').regions).toEqual(['fr']);
    expect(tag('LAT| DE PELICULA', 'LAT| GENERAL', 'la.Canal De Pelicula')).toBe('ES');
  });

  it('reads Indian languages and Spanish for a Latin America list without a country', () => {
    expect(channelTags([{ name: 'Star Sports 1', categoryName: 'IN| TAMIL' }])[0].language).toBe('ta');
    expect(tag('Star Sports 1', 'ASIA| TAMIL')).toBe('TA');
    expect(tag('PUNJABI| PTC PUNJABI USA', 'ASIA| PUNJABI')).toBe('PA');
    expect(tag('ESPN 2', 'LAT| GENERAL')).toBe('ES');
  });

  it('takes the country from the other copies of the station when they agree', () => {
    const tags = channelTags([
      { name: 'NO: TV 2 Sport 1', categoryName: 'NO| NORWAY' },
      { name: 'TV2 SPORT 1 UHD', categoryName: '4K| UHD 3840P' },
    ]);
    expect(tags[1]).toMatchObject({ region: 'no', language: 'no', inferred: 'copies' });
  });

  it('leaves the country out when the copies disagree, and never overrides a stated country', () => {
    const tags = channelTags([
      { name: 'DE: Eurosport 1', categoryName: 'DE| SPORT' },
      { name: 'IT: Eurosport 1', categoryName: 'IT| SPORT' },
      { name: 'Eurosport 1 UHD', categoryName: '4K| UHD 3840P' },
      { name: 'SE: TV 2 Sport 1', categoryName: 'SE| SWEDEN' },
      { name: 'NO: TV 2 Sport 1', categoryName: 'NO| NORWAY' },
    ]);
    expect(tags[2]).toEqual({});
    expect(tags[3]).toEqual({ language: 'sv', region: 'se' });
  });

  it('knows the UK Sky Sports and TNT Sports brands, but not the singular "Sky Sport"', () => {
    expect(tag('Sky Sports Premier League UHD', '4K| UHD 3840P')).toBe('EN');
    expect(tag('TNT Sports 1 4K', '4K| UHD 3840P')).toBe('EN');
    expect(tag('Sky Sport 1 UHD', '4K| UHD 3840P')).toBeUndefined();
  });

  it('shows a Nordic station with no country under the Scandinavian filter without naming a country', () => {
    const [t] = channelTags([{ name: 'V SPORT+ UHD', categoryName: '4K| UHD 3840P' }]);
    expect(t.region).toBeUndefined();
    expect(languageGroup(t.language)).toBe('scandinavian');
    expect(languageTag(t.language, t.region)).toBe('NORDIC');
  });
});
