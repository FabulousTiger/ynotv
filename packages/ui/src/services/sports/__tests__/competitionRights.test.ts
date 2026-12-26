import { describe, it, expect } from 'vitest';
import { DEFAULT_COMPETITION_BROADCASTERS, mergeBroadcasterTables, broadcasterForChannel, broadcastersForListingName, channelNameForms, normaliseListingName } from '../broadcasters';
import { parseChannelLabel, channelLanguage, filterByLanguage } from '../channelLabels';
import { rankCandidates, withLanguageReserve } from '../streamRanking';

const tables = mergeBroadcasterTables();
const claim = (name: string, category: string) => {
  const l = parseChannelLabel(name, category);
  return broadcasterForChannel(l.base, tables, l.regions)?.id;
};
const row = (id: string, name: string, categoryName: string) => ({ channel: { stream_id: id, name } as any, categoryName, programs: [] });
const match = (leagueId: string) => ({ start: Date.parse('2027-01-09T15:00:00Z'), home: 'Arsenal', away: 'Chelsea', leagueId });

describe('default rights for every competition', () => {
  it('every row names a known broadcaster of its own country', () => {
    const country = new Map(tables.broadcasters.map((b) => [b.id, b.country]));
    for (const [comp, byCountry] of Object.entries(DEFAULT_COMPETITION_BROADCASTERS)) {
      for (const [code, ids] of Object.entries(byCountry)) {
        for (const id of ids) expect(country.get(id), `${comp} ${code} ${id}`).toBe(code);
      }
    }
  });

  it('keeps the Norwegian, Swedish, Danish and earlier UK rows as they were', () => {
    const viaplay = { no: ['viaplay-no'], se: ['viaplay-se'], dk: ['viaplay-dk'] };
    const before: Record<string, Record<string, string[]>> = {
      'soccer-eng.1': { ...viaplay, gb: ['sky-gb', 'tnt-gb'] },
      'soccer-eng.2': { ...viaplay, gb: ['sky-gb'] },
      'soccer-eng.fa': { no: ['viaplay-no'], gb: ['tnt-gb', 'bbc-gb'] },
      'soccer-eng.league_cup': { no: ['viaplay-no'], gb: ['sky-gb', 'itv-gb'] },
      'soccer-eng.charity': { gb: ['tnt-gb'] },
      'soccer-uefa.champions': { no: ['tv2-no'], gb: ['tnt-gb', 'amazon-gb'] },
      'soccer-uefa.europa': { no: ['viaplay-no', 'tv2-no'], gb: ['tnt-gb'] },
      'soccer-uefa.europa.conf': { no: ['viaplay-no', 'tv2-no'], gb: ['tnt-gb'] },
      'soccer-uefa.super_cup': { gb: ['tnt-gb'] },
      'soccer-esp.1': { no: ['viaplay-no'], gb: ['premier-gb'] },
      'soccer-esp.copa_del_rey': { no: ['disney-no'], gb: ['premier-gb'] },
      'soccer-ita.coppa_italia': { gb: ['premier-gb'] },
      'soccer-ger.1': { no: ['viaplay-no'] },
      'soccer-fra.1': { no: ['viaplay-no'] },
    };
    for (const [comp, old] of Object.entries(before)) {
      for (const code of ['no', 'se', 'dk', 'gb']) {
        // La Liga and others only gain rows where there was none.
        if (old[code]) expect(DEFAULT_COMPETITION_BROADCASTERS[comp][code], `${comp} ${code}`).toEqual(old[code]);
      }
    }
  });

  it.each([
    ['soccer-eng.fa', 'us', 'CA', 'US: ESPN [HD]', 'US| Vista SPORT', 'Rights US: ESPN'],
    ['soccer-eng.fa', 'ca', 'CA', 'CA EN: Sportsnet ONE [4K]', 'CA| Arena EN', 'Rights CA: Sportsnet'],
    ['soccer-esp.1', 'ca', 'CA', 'CA EN: TSN-1 FHD', 'CA| Arena EN', 'Rights CA: TSN'],
    ['soccer-uefa.champions', 'ie', 'IE', 'IRL: Rte TWO [4K]', 'IE| Vista IRELAND HD/4K', 'Rights IE: RTÉ'],
    ['soccer-ita.1', 'au', 'AU', 'AU: Bein SPORTS 1 [HD]', 'AU| Vista AUSTRALIA VIP', 'Rights AU: beIN SPORTS'],
    ['soccer-ita.1', 'gb', 'GB', 'UK: DAZN 1 [ᴴᴰ ◉]', 'UK| Arena ᴴᴰ', 'Rights GB: DAZN'],
    ['soccer-uefa.nations', 'us', 'US', 'US: Fox SPORTS 1 [HD]', 'US| Vista FOX', 'Rights US: FOX Sports'],
    ['soccer-fifa.wwc', 'nz', 'NZ', 'NZ: TVNZ 1 [ᴿᴬᵂ]', 'NZ| Vista NEW ZEALAND', 'Rights NZ: TVNZ'],
  ])('%s suggests the %s rights channel', (leagueId, _c, _d, name, category, reason) => {
    const ranked = rankCandidates([row('x', name, category)], match(leagueId), [], tables);
    expect(ranked.map((r) => [r.matchReason, r.language])).toEqual([[reason, 'en']]);
  });

  it('keeps the rights result of an untagged US station whose country comes from its other copies', () => {
    const stations = new Map([['fox sports 1', 'us']]);
    const ranked = rankCandidates([row('x', 'FOX SPORTS 1 UHD', '4K| UHD 3840P')], match('soccer-uefa.nations'), [], tables, stations);
    expect(ranked.map((r) => [r.matchReason, r.region])).toEqual([['Rights US: FOX Sports', 'us']]);
  });

  it('keeps Norway before the UK and both before the English-speaking countries without a filter', () => {
    const ranked = withLanguageReserve(rankCandidates([
      row('us', 'US: ESPN [HD]', 'US| Vista SPORT'),
      row('gb', 'UK: TNT SPORTS 1 [ᴴᴰ]', 'UK| Arena ᴴᴰ'),
      row('no', 'NO: V SPORT 1 [ᴴᴰ]', 'NO| NORWAY Extra'),
    ], match('soccer-eng.fa'), [], tables), 15);
    expect(filterByLanguage(ranked, []).map((r) => r.stream_id)).toEqual(['no', 'gb', 'us']);
  });

  it('keeps an unlabelled DAZN channel Norwegian and leaves Spanish and regional feeds alone', () => {
    expect(broadcasterForChannel('dazn 1', tables)?.id).toBe('dazn-no');
    expect(claim('AT&T: ESPN DEPORTES [ᴿᴬᵂ]', 'US| Vista AT&T')).toBeUndefined();
    expect(claim('MT: TSN-1 FHD', 'MA| Vista MALTA')).toBeUndefined();
    expect(claim('AT&T: SPORTSNET PITTSBURGH', 'US| AT&T')).toBeUndefined();
    expect(claim('CA FR: TSN/RDS Arena 3 FHD', 'CA| Arena FR')).toBeUndefined();
  });

  it('keeps NBCSN listings off the local NBC stations ("NBCSN Extra", "NBC Sports Network")', () => {
    const ids = (name: string) => broadcastersForListingName(name, 'us', tables).map((b) => b.id);
    expect(ids('NBCSN Extra')).toEqual(['nbcsn-us']);
    expect(ids('NBC Sports Network 4K')).toEqual(['nbcsn-us']);
    expect(ids('NBC')).toEqual(['nbc-us']);
    expect(claim('US: NBCSN', 'US| SPORT')).toBe('nbcsn-us');
    expect(claim('US: NBC 4 NEW YORK (WNBC) HD', 'US| NBC')).toBe('nbc-us');
    const ranked = rankCandidates([
      row('wnbc', 'US: NBC 4 NEW YORK (WNBC) HD', 'US| NBC'),
      row('nbcsn', 'US: NBCSN', 'US| SPORT'),
    ], match('soccer-eng.1'), [{ country: 'us', broadcasters: ['NBCSN Extra'] }], tables);
    expect(ranked.map((r) => [r.stream_id, r.matchReason])).toEqual([['nbcsn', 'TV US: NBCSN']]);
  });

  it('never suggests the TV channels for a streaming-only listing (ESPN+, Paramount+, Fox One)', () => {
    const cands = [row('espn', 'US: ESPN [HD]', 'US| Vista SPORT'), row('cbssn', 'US: CBS SPORTS NETWORK [HD]', 'US| Vista SPORT'), row('fs1', 'US: Fox SPORTS 1 [HD]', 'US| Vista FOX')];
    for (const [leagueId, name] of [['soccer-eng.fa', 'ESPN+'], ['soccer-eng.2', 'Paramount+ (US)'], ['soccer-uefa.nations', 'Fox One']]) {
      expect(broadcastersForListingName(name, 'us', tables), name).toEqual([]);
      expect(rankCandidates(cands, match(leagueId), [{ country: 'us', broadcasters: [name] }], tables), name).toEqual([]);
    }
    // Championship: FotMob lists most US matches on Paramount+ only, so no default CBS row either.
    expect(rankCandidates(cands, match('soccer-eng.2'), [], tables)).toEqual([]);
    expect(broadcastersForListingName('CBS Sports Network', 'us', tables).map((b) => b.id)).toEqual(['cbs-us']);
  });

  it('reads "CA EN:" as Canada, not as part of the channel name', () => {
    const l = parseChannelLabel('CA EN: TSN-1 FHD', 'CA| Arena EN');
    expect([l.base, l.regions, channelLanguage(l, 'CA| Arena EN')]).toEqual(['tsn 1', ['ca'], 'en']);
    expect(channelLanguage(parseChannelLabel('CA EN: Univision [HD]', 'CA| Vista CANADA'), 'CA| Vista CANADA')).toBe('es');
  });
});

describe('provider spellings of listed channels', () => {
  it('matches TV2 SPORT PREMIUM 1, BBC 1 and NBC SN to their listing names', () => {
    expect(channelNameForms(normaliseListingName('TV 2 Sport Premium'))).toContain('tv2 sport premium 1');
    expect(channelNameForms(normaliseListingName('BBC One'))).toContain('bbc 1');
    expect(channelNameForms(normaliseListingName('NBCSN'))).toContain('nbc sn');
  });

  it('gives NBC SN to NBCSN, not the local NBC stations, and TV 2 Direkte to TV 2', () => {
    expect(claim('US: NBC SN [HD]', 'US| Vista SPORTS')).toBe('nbcsn-us');
    expect(claim('NO: TV 2 DIREKTE', 'NO| NORWAY')).toBe('tv2-no');
  });
});
