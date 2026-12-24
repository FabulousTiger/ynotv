import { describe, expect, it } from 'vitest';
import type { StoredChannel } from '../../../db';
import { collapseStations, type SearchRow } from '../../searchModel';
import { mergeBroadcasterTables } from '../broadcasters';
import { buildMatchPanelRows, keepRowForLanguages, matchChannelsFirst, mergeMatchRows, rowLanguage } from '../matchPanel';
import { rankCandidates, type Candidate, type RankedChannel } from '../streamRanking';

const KICKOFF = Date.parse('2026-12-26T15:00:00Z');
const event = { start: KICKOFF, home: 'Arsenal', away: 'Brighton & Hove Albion', leagueId: 'soccer-eng.1' };
const tables = mergeBroadcasterTables(null);

function channel(id: string, name: string, extra: Partial<StoredChannel> = {}): StoredChannel {
  return { stream_id: id, source_id: 's1', name, category_ids: [], direct_url: '', ...extra } as StoredChannel;
}

function cand(id: string, name: string, titles: string[] = []): Candidate {
  return {
    channel: channel(id, name),
    programs: titles.map((title) => ({ title, start: KICKOFF - 15 * 60_000, end: KICKOFF + 2 * 3_600_000 })),
  };
}

describe('match panel rows from the ranking', () => {
  // The owner's case: the UK listing says the match is on Sky Sports Cricket, whose guide says cricket.
  const ranked = rankCandidates([
    cand('cricket', 'UK: Sky Sports Cricket', ['Live Test Cricket']),
    cand('main', 'UK: Sky Sports Main Event', ['Live Super Sunday']),
    cand('epg', 'UK: Sky Sports Mix', ['Premier League: Arsenal v Brighton']),
    cand('tnt', 'UK: TNT Sports 1', ['Live Football']),
    cand('vsport', 'NO: V Sport 1', ['Fotball']),
    cand('other', 'UK: BBC One', ['EastEnders']),
  ], event, [{ country: 'gb', broadcasters: ['Sky Sports Cricket', 'Sky Sports Main Event'] }], tables);
  const rows = buildMatchPanelRows([], ranked);
  const byId = new Map(rows.map((r) => [r.channel.stream_id, r]));

  it('takes a listed channel as showing the match even when its guide shows another sport', () => {
    expect(byId.get('cricket')?.group).toBe('showing');
    expect(byId.get('main')?.group).toBe('showing');
  });

  it('ranks the guide naming the match first, then the listings', () => {
    const showing = rows.filter((r) => r.group === 'showing').map((r) => r.channel.stream_id);
    expect(showing[0]).toBe('epg');
    expect(showing.slice(1)).toEqual(['main', 'cricket']);
  });

  it('puts rights holders and other channels of a listed broadcaster under might show it', () => {
    expect(byId.get('vsport')?.group).toBe('might');
    expect(byId.get('vsport')?.reason).toMatch(/^Rights NO/);
    expect(byId.has('other')).toBe(false);
  });

  it('gives every row a reason', () => {
    for (const row of rows) expect(row.reason).not.toBe('');
  });
});

// Names checked 2026-12-24 against a real provider list: every Sky, TNT, V Sport, Viaplay and TV 2 listing name
// on the saved FotMob and live-footballontv pages maps to a channel, except services, apps and "TBC".
describe('listing names on a real provider list', () => {
  const rank = (names: string[], listings: { country: string; broadcasters: string[] }[]) =>
    buildMatchPanelRows([], rankCandidates(names.map((n, i) => cand(String(i), n, ['Live Football'])), event, listings, tables));

  it('maps Sky 4K listing names to the 4K event slot', () => {
    for (const listed of ['Sky Sports Ultra HDR', 'Sky Sports UHD 1', 'Sky Sports UHD 2']) {
      const rows = rank(['4K: SKY SPORTS ᵁᴴᴰ ³⁸⁴⁰ᴾ (EVENT)'], [{ country: 'gb', broadcasters: [listed] }]);
      expect(rows.map((r) => [r.group, r.reason])).toEqual([['showing', `TV GB: ${listed}`]]);
    }
  });

  it('takes an Irish listing as naming the UK Sky and TNT channels', () => {
    const rows = rank(['UK: SKY SPORTS FOOTBALL ᴴᴰ', 'UK: TNT SPORTS 1 ᴴᴰ ◉', 'UK: SKY SPORTS+ ᴴᴰ'],
      [{ country: 'ie', broadcasters: ['Sky Sports Football', 'TNT Sports 1', 'Sky Sports+ HD'] }]);
    expect(rows.filter((r) => r.group === 'showing').map((r) => r.channel.stream_id).sort()).toEqual(['0', '1', '2']);
  });

  it('keeps a UK listing ahead of an Irish one for the same UK channel', () => {
    const rows = rank(['UK: SKY SPORTS MAIN EVENT'], [
      { country: 'gb', broadcasters: ['Sky Sports Main Event'] }, { country: 'ie', broadcasters: ['Sky Sports Main Event'] },
    ]);
    expect(rows[0].reason).toBe('TV GB: Sky Sports Main Event');
  });
});

describe('buildMatchPanelRows', () => {
  const r = (id: string, evidence: RankedChannel['evidence'], score: number): RankedChannel =>
    ({ ...channel(id, `Ch ${id}`), evidence, matchScore: score, matchReason: `why ${id}`, language: 'en' });

  it('lists linked channels first, each channel once, and leaves plain name hits out', () => {
    const rows = buildMatchPanelRows(
      [{ channel: channel('link', 'NO: V Sport Premier League 1'), teamName: 'Arsenal' }],
      [r('legacy', 'legacy', 100), r('link', 'listed', 1000), r('fam', 'family', 520), r('epg', 'epg', 600)]
    );
    expect(rows.map((x) => [x.channel.stream_id, x.group])).toEqual([
      ['link', 'showing'], ['epg', 'showing'], ['fam', 'might'],
    ]);
    expect(rows[0].reason).toBe('Linked: Arsenal');
    expect(rows[0].language).toBe('no');
  });
});

describe('folded copies of a listed channel', () => {
  // Review 2026-12-24: one row per region+name dropped the other provider/quality copies, so "+N" never showed.
  const cands: Candidate[] = [
    { channel: channel('a1', 'UK: TNT SPORTS 1 HD', { source_id: 'provA' }), categoryName: 'UK| SPORT', programs: [] },
    { channel: channel('b1', 'UK: TNT Sports 1 FHD', { source_id: 'provB' }), categoryName: 'UK| SPORTS', programs: [] },
    { channel: channel('c1', 'UK: TNT SPORTS 1', { source_id: 'provC' }), categoryName: 'UK| SPORT', programs: [] },
  ];
  const ranked = rankCandidates(cands, event, [{ country: 'gb', broadcasters: ['TNT Sports 1'] }], tables);

  it('keeps one ranked row with the copies attached', () => {
    expect(ranked).toHaveLength(1);
    expect(ranked[0].variantCount).toBe(2);
    expect(ranked[0].copies?.map((c) => c.stream_id).sort()).toEqual(['a1', 'b1', 'c1'].filter((id) => id !== ranked[0].stream_id));
  });

  it('gives every copy a panel row that collapses into one station with variants', () => {
    const rows = buildMatchPanelRows([], ranked);
    expect(rows.map((r) => r.channel.stream_id).sort()).toEqual(['a1', 'b1', 'c1']);
    expect(new Set(rows.map((r) => `${r.group}${r.rank}${r.region}`)).size).toBe(1);
    const toRow = (ch: StoredChannel): SearchRow => ({
      channel: ch, key: `${ch.source_id}::${ch.stream_id}`, sourceId: ch.source_id, providerName: ch.source_id, categoryLabel: '', name: ch.name, match: 'name',
    });
    const stations = collapseStations(mergeMatchRows([], rows, toRow));
    expect(stations).toHaveLength(1);
    expect(stations[0].variants).toHaveLength(2);
  });
});

// Review 2026-12-24: with the Search & probe panel off, the old dialog only got the text search's channels.
describe('matchChannelsFirst', () => {
  it('puts the match channels before the text search channels, each once', () => {
    const rows = [
      { channel: channel('m1', 'UK: TNT Sports 1'), group: 'showing' as const, rank: 2, reason: 'TV GB' },
      { channel: channel('t2', 'UK: Sky Sports Mix'), group: 'might' as const, rank: 6, reason: 'Rights' },
    ];
    expect(matchChannelsFirst(rows, [channel('t1', 'a'), channel('t2', 'b')]).map((c) => c.stream_id)).toEqual(['m1', 't2', 't1']);
    expect(matchChannelsFirst([], [channel('t1', 'a')]).map((c) => c.stream_id)).toEqual(['t1']);
  });
});

describe('mergeMatchRows', () => {
  const textRow = (id: string): SearchRow => ({
    channel: channel(id, `Ch ${id}`), key: `s1:${id}`, sourceId: 's1', providerName: 'P', categoryLabel: 'UK| SPORTS',
    name: `Ch ${id}`, match: 'live', matchedProgramTitle: 'Arsenal v Brighton',
  });

  it('keeps the text search rows after the match rows and its programme details on shared channels', () => {
    const merged = mergeMatchRows([textRow('a'), textRow('b')], [
      { channel: channel('b', 'Ch b'), group: 'showing', rank: 1, reason: 'EPG' },
      { channel: channel('c', 'Ch c'), group: 'might', rank: 6, reason: 'Rights' },
    ], (ch) => ({ ...textRow(ch.stream_id), match: 'name', matchedProgramTitle: undefined }));
    expect(merged.map((x) => [x.channel.stream_id, x.matchGroup])).toEqual([['b', 'showing'], ['c', 'might'], ['a', undefined]]);
    expect(merged[0].matchedProgramTitle).toBe('Arsenal v Brighton');
    expect(merged[1].match).toBe('name');
  });

  // Review 2026-12-24: every match row was 'name', so the "Airing now" filter hid the channels showing the match.
  it('marks name-only match rows airing or upcoming from the kick-off', () => {
    const toRow = (ch: StoredChannel) => ({ ...textRow(ch.stream_id), match: 'name' as const, matchedProgramTitle: undefined });
    const match = [{ channel: channel('c', 'Ch c'), group: 'showing' as const, rank: 2, reason: 'TV GB' }];
    const at = (nowMs: number) => mergeMatchRows([textRow('a')], match, toRow, { startMs: KICKOFF, nowMs })[0];
    expect(at(KICKOFF + 30 * 60_000)).toMatchObject({ match: 'live', matchStartMs: KICKOFF });
    expect(at(KICKOFF - 60 * 60_000)).toMatchObject({ match: 'upcoming', matchStartMs: KICKOFF });
    expect(at(KICKOFF + 3 * 3_600_000).match).toBe('name');
    expect(mergeMatchRows([textRow('a')], match, toRow)[0].match).toBe('name');
    // A row the text search found airing keeps its own programme kind.
    const found = mergeMatchRows([textRow('c')], match, toRow, { startMs: KICKOFF, nowMs: KICKOFF - 60 * 60_000 })[0];
    expect(found.match).toBe('live');
  });

  it('returns the text rows unchanged without a match', () => {
    const rows = [textRow('a')];
    expect(mergeMatchRows(rows, [], () => textRow('x'))).toBe(rows);
  });

  it('reads the language of a plain row from its name and category', () => {
    expect(rowLanguage({ channel: channel('n', 'NO: TV 2 Sport 1'), categoryLabel: '' })).toBe('no');
    expect(rowLanguage({ channel: channel('n', 'Sky Sports Mix'), categoryLabel: 'UK| SPORTS' })).toBe('en');
  });

  it('tags a plain row with no country by brand or as Nordic', () => {
    expect(rowLanguage({ channel: channel('n', 'SKY SPORTS F1 UHD'), categoryLabel: '4K| UHD 3840P' })).toBe('en');
    expect(rowLanguage({ channel: channel('n', 'V SPORT+ UHD'), categoryLabel: '4K| UHD 3840P' })).toBe('nordic');
  });
});

describe('folded copies keep their own evidence', () => {
  it('lists an FHD copy whose guide shows another match under might show it', () => {
    const ranked = rankCandidates([
      cand('hd', 'UK: Sky Sports Main Event HD', ['Premier League: Arsenal v Brighton']),
      cand('fhd', 'UK: Sky Sports Main Event FHD', ['Premier League: Chelsea v Tottenham']),
    ], event, [{ country: 'gb', broadcasters: ['Sky Sports Main Event'] }], tables);
    expect(ranked).toHaveLength(1);
    const byId = new Map(buildMatchPanelRows([], ranked).map((r) => [r.channel.stream_id, r]));
    expect(byId.get('hd')?.group).toBe('showing');
    expect(byId.get('fhd')?.group).toBe('might');
  });

  it('lists two copies whose guides both show another match under might show it', () => {
    const ranked = rankCandidates([
      cand('hd', 'UK: Sky Sports Main Event HD', ['Premier League: Chelsea v Tottenham']),
      cand('fhd', 'UK: Sky Sports Main Event FHD', ['Premier League: Chelsea v Tottenham']),
    ], event, [{ country: 'gb', broadcasters: ['Sky Sports Main Event'] }], tables);
    expect(ranked).toHaveLength(1);
    expect(buildMatchPanelRows([], ranked).map((r) => r.group)).toEqual(['might', 'might']);
  });
});

describe('keepRowForLanguages', () => {
  const row = (name: string, extra: Partial<SearchRow> = {}) =>
    ({ channel: channel(name, name), categoryLabel: '', matchGroup: 'might', matchRank: 5, ...extra }) as SearchRow;
  it('drops French, Spanish and German match rows under English only', () => {
    for (const language of ['fr', 'es', 'de']) {
      expect(keepRowForLanguages(row('X', { language }), ['en'])).toBe(false);
    }
    expect(keepRowForLanguages(row('FR: Canal+ Sport'), ['en'])).toBe(false);
  });
  it('keeps English, unknown-language match rows and linked rows', () => {
    expect(keepRowForLanguages(row('UK: Sky Sports Main Event'), ['en'])).toBe(true);
    expect(keepRowForLanguages(row('ZEBRA 9'), ['en'])).toBe(true);
    expect(keepRowForLanguages(row('FR: Canal+ Sport', { matchRank: 0, matchGroup: 'showing' }), ['en'])).toBe(true);
    expect(keepRowForLanguages(row('ZEBRA 9', { matchGroup: undefined }), ['en'])).toBe(false);
  });
});
