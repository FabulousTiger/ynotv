import { expect, it } from 'vitest';
import {
  bestPlayableRow, collapseStations, duplicateMergeKey, filterRows, orderAfterRank, probeOrder, stationKey, groupRows, manualKey, mergeManualOrder, moveManualRow, orderRows, pinFirst, rowProgramme, rowQualityHint, rowTitle, splitStationCopies, statusOf,
  type SearchRow,
} from '../searchModel';

it('moves newly ranked rows to the requested visible slot while preserving hidden keys', () => {
  const saved = ['a', 'hidden', 'b'];
  const visible = ['a', 'b', 'new'];
  expect(moveManualRow(saved, visible, 'new', 0)).toEqual(['new', 'hidden', 'a', 'b']);
  expect(moveManualRow(saved, visible, 'a', 2)).toEqual(['b', 'hidden', 'new', 'a']);
  expect(moveManualRow(saved, visible, 'a', -1)).toBe(saved);
  expect(moveManualRow(saved, visible, 'missing', 0)).toBe(saved);
});
import type { ProbeChannelResult } from '../stream-probe';

function row(id: string, fields: Partial<SearchRow> = {}, probe?: Partial<ProbeChannelResult>): SearchRow {
  const sourceId = fields.sourceId ?? 'p1';
  return {
    channel: { source_id: sourceId, stream_id: id, name: id, category_ids: [], direct_url: '' },
    sourceId, key: `${sourceId}::${id}`, name: id, providerName: 'Zulu', categoryLabel: 'Sports',
    match: 'name', ...fields,
    probe: probe && { source_id: sourceId, stream_id: id, name: id, url: '', status: 'alive', ...probe },
  };
}

it('breaks equal probe quality by match evidence before the channel name', () => {
  const event = row('A Main Event', { matchRank: 1 }, { height: 1080 });
  const linked = row('B Premier League', { matchRank: 0 }, { height: 1080 });
  const better = row('C Cricket', { matchRank: 2 }, { height: 2160 });
  expect(orderRows([event, linked, better], 'quality').map((r) => r.name)).toEqual(['C Cricket', 'B Premier League', 'A Main Event']);
  expect(orderRows([row('b', {}, { height: 1080 }), row('a', {}, { height: 1080 })], 'quality').map((r) => r.name)).toEqual(['a', 'b']);
});

it('combines filters while retaining input order and treats empty sets as unrestricted', () => {
  const z = row('z', { match: 'live', official: true }, { fps: 60, height: 720 });
  const a = row('a', { match: 'upcoming', official: true }, { fps: 50, height: 1080 });
  const rows = [
    row('other provider', { sourceId: 'p2', match: 'live', official: true }, z.probe), z,
    row('other category', { categoryLabel: 'News', match: 'live', official: true }, z.probe),
    row('unofficial', { match: 'live' }, z.probe), row('name', { official: true }, z.probe),
    row('low fps', { match: 'live', official: true }, { fps: 25, height: 720 }),
    row('low height', { match: 'live', official: true }, { fps: 60, height: 480 }),
    row('waiting', { match: 'live', official: true }, { status: 'pending', fps: 60, height: 720 }), a,
  ];
  expect(filterRows(rows, {
    providers: new Set(['p1']), match: new Set(['live', 'upcoming']), status: new Set(['alive']),
    minFps: 50, minHeight: 720, categories: new Set(['Sports']), officialOnly: true,
  })).toEqual([z, a]);
  expect(filterRows(rows, { providers: new Set(), match: new Set(), status: new Set(), categories: new Set() })).toEqual(rows);
});

it('keeps the probe rank buckets and puts resolution ahead of frame rate', () => {
  const dead = row('blocked', {}, { status: 'drm' });
  const unknown = row('unprobed');
  const low = row('HD', {}, { height: 1080, fps: 25 });
  const pending = row('pending', {}, { status: 'probing' });
  const audioOnly = row('audio only', {}, { audio_codec: 'aac' });
  const high = row('HFR', {}, { height: 720, fps: 50 });
  const rows = [dead, unknown, low, pending, audioOnly, high];
  expect(rows.map(statusOf)).toEqual(['dead', 'waiting', 'alive', 'waiting', 'dead', 'alive']);
  expect(orderRows(rows, 'quality')).toEqual([low, high, unknown, pending, dead, audioOnly]);
});

it('uses frame rate, then language, then bitrate within the same resolution', () => {
  const other = row('DE: Sport', {}, { height: 1080, fps: 50, video_bitrate_kbps: 9000 });
  const en = row('UK: Sport', {}, { height: 1080, fps: 50, video_bitrate_kbps: 7000 });
  const dk = row('DK: Sport', {}, { height: 1080, fps: 50, video_bitrate_kbps: 6000 });
  const no = row('NO: Sport', {}, { height: 1080, fps: 50, video_bitrate_kbps: 5000 });
  const noFaster = row('NO: Sport A', {}, { height: 1080, fps: 50, video_bitrate_kbps: 6000 });
  const higherFps = row('DE: Sport A', {}, { height: 1080, fps: 60 });
  const rows = [other, en, dk, no, higherFps, noFaster];
  expect(orderRows(rows, 'quality')).toEqual([higherFps, noFaster, no, dk, en, other]);
  expect(orderRows(rows, 'manual', [en.key])).toEqual([en, higherFps, noFaster, no, dk, other]);
});

it('sorts by name or provider then name and appends unlisted manual rows in quality order', () => {
  const z = row('Zulu', {}, { fps: 60 });
  const a = row('Alpha');
  const b = row('Bravo', { sourceId: 'p2', providerName: 'Alpha' });
  const rows = [z, b, a];
  expect(orderRows(rows, 'name')).toEqual([a, b, z]);
  expect(orderRows(rows, 'source')).toEqual([b, a, z]);
  expect(orderRows(rows, 'manual', ['missing', a.key, a.key])).toEqual([a, z, b]);
  expect(orderRows(rows, 'manual')).toEqual(orderRows(rows, 'quality'));
  expect(rows).toEqual([z, b, a]);
});

it('groups in first-appearance order by provider identity, category, or event minute and title', () => {
  const a = row('a', { matchStartMs: 61_000, eventTitle: 'Match' });
  const b = row('b', { sourceId: 'p2', categoryLabel: 'News', matchStartMs: 119_000, eventTitle: 'Match' });
  const c = row('c', { matchStartMs: 120_000, eventTitle: 'Match' });
  const d = row('d', { matchStartMs: 61_000, eventTitle: 'Other match' });
  const rows = [a, b, c, d];
  expect(groupRows(rows, 'none')).toEqual([{ id: 'all', label: '', rows }]);
  expect(groupRows(rows, 'provider')).toEqual([
    { id: 'p1', label: 'Zulu', rows: [a, c, d] }, { id: 'p2', label: 'Zulu', rows: [b] },
  ]);
  expect(groupRows(rows, 'category').map((group) => group.rows)).toEqual([[a, c, d], [b]]);
  expect(groupRows(rows, 'event').map((group) => [group.label, group.rows])).toEqual([
    ['Match', [a, b]], ['Match', [c]], ['Other match', [d]],
  ]);
});

it('keys manual order by normalized query, scope, group mode, and group ID', () => {
  const key = manualKey('  BIG\tMatch ', ' All ', 'provider', ' P1 ');
  expect(key).toBe(manualKey('big match', 'all', 'provider', 'p1'));
  expect(key).not.toBe(manualKey('big match', 'all', 'category', 'p1'));
  expect(key).not.toBe(manualKey('big match', 'all', 'provider', 'p2'));
  expect(key).not.toBe(manualKey('big match', 'live', 'provider', 'p1'));
});

it('reorders only visible slots, appends new keys, and keeps pinned keys in relative order', () => {
  const saved = ['hidden1', 'a', 'hidden2', 'b', 'hidden3'];
  const merged = mergeManualOrder(saved, ['new1', 'b', 'new2', 'a']);
  expect(merged).toEqual(['hidden1', 'b', 'hidden2', 'a', 'hidden3', 'new1', 'new2']);
  expect(pinFirst(merged, new Set(['a', 'hidden2', 'missing']))).toEqual([
    'hidden2', 'a', 'hidden1', 'b', 'hidden3', 'new1', 'new2',
  ]);
});

it.each([
  ['US:  ESPN (HD) RAW', 'espn'], ['UK| ESPN (FHD) UHD', 'espn'], ['DE - ESPN (UHD) 4K', 'espn'],
  ['ESPN(4K) HD FHD', 'espn'], ['US: UK| Draw UHDTV', 'uk| draw uhdtv'],
])('normalizes duplicate channel name %s', (name, key) => {
  expect(duplicateMergeKey(row('a', { name }))).toBe(key);
});

const named = (id: string, name: string, epg?: string, probe?: Partial<ProbeChannelResult>, sourceId = 'p1') => {
  const r = row(id, { name, sourceId }, probe);
  return { ...r, channel: { ...r.channel, name, epg_channel_id: epg } };
};

it.each([
  ['Fulham vs Arsenal @ Dec 30 8:20 PM :Viaplay NO 04', 'NO| VIAPLAY PPV', 'Viaplay NO 04'],
  ['NEXT | PREMIER LEAGUE FULHAM - ARSENAL | Wed 30 Dec 20:25 CET (DK) | 8K EXCLUSIVE', 'DK| VIAPLAY PPV', 'Viaplay DK'],
  ['Live | Fulham x Arsenal | Premier League | 8K EXCLUSIVE | PT: DAZN PPV 9', 'PT| DAZN PPV', 'PT: DAZN PPV 9'],
  ['EPL 03: 19:30 Fulham vs Arsenal', 'UK| EPL PREMIER LEAGUE PPV', 'EPL 03'],
  ['SE: V Sport Premium ᴿᴬᵂ ⱽᴵᴾ ⁸ᴷ', 'SE| SWEDEN', 'SE: V Sport Premium'],
  ['Viaplay NO 04 ᴴᴰ', 'NO| VIAPLAY PPV', 'Viaplay NO 04'],
])('shows the station as the title for %s', (name, categoryLabel, title) => {
  expect(rowTitle({ ...named('id', name), categoryLabel })).toBe(title);
});

it('uses a name quality hint and skips repeated programme text', () => {
  expect(rowQualityHint('Sport ³⁸⁴⁰ᴾ')).toBe(2160);
  expect(rowQualityHint('Sport 576p')).toBe(576);
  expect(rowQualityHint('Sport ᴿᴬᵂ')).toBe(0);
  const station = named('1', 'TV 2 Sport 1 ᴴᴰ');
  const row = { ...station, matchedProgramTitle: 'TV 2 Sport 1', nowProgramTitle: 'Fulham vs Arsenal' };
  expect(rowProgramme(row, rowTitle(row))).toBe('Fulham vs Arsenal');
  expect(rowProgramme({ ...row, nowProgramTitle: 'TV 2 Sport 1 HD' }, rowTitle(row))).toBeUndefined();
});

it('uses the PPV category for language or tag suffixes and keeps fixtures distinct', () => {
  const ppv = (id: string, fixture: string, suffix: string) => ({
    ...named(id, `20:30 ${fixture} | ${suffix}`), categoryLabel: 'VIAPLAY PPV',
  });
  const arsenal = ppv('a', 'Fulham vs Arsenal', 'ENGLISH');
  const copy = ppv('b', 'Fulham vs Arsenal', 'WORLD FEED');
  const chelsea = ppv('c', 'Fulham vs Chelsea', 'ENGLISH');
  expect(rowTitle(arsenal)).toBe('Viaplay');
  expect(rowTitle(copy)).toBe('Viaplay');
  expect(collapseStations([arsenal, copy, chelsea])).toHaveLength(2);
});

it('keeps copies with different measured resolution or fps visible, across providers', () => {
  const name = 'NO: V Sport 1';
  const lead = named('a', name, undefined, { height: 1080, fps: 50, bitrate_kbps: 7000 });
  const same = named('b', name, undefined, { height: 1080, fps: 50 }, 'p2');
  const lowerFps = named('c', name, undefined, { height: 1080, fps: 25 }, 'p2');
  const lowerResolution = named('d', name, undefined, { height: 720, fps: 50 });
  const waiting = named('e', name);
  const [station] = collapseStations([waiting, same, lowerFps, lead, lowerResolution]);
  expect(station.row).toBe(lead);
  expect(splitStationCopies(station.row, station.variants)).toEqual({ visible: [lowerFps, lowerResolution], hidden: [same, waiting] });
  expect(collapseStations([same, lead], [same.key])[0].row).toBe(same);
});

it('shows only one copy of a secondary measured resolution and frame rate', () => {
  const name = 'NO: V Sport 1';
  const lead = named('a', name, undefined, { height: 1080, fps: 50 });
  const secondary = named('b', name, undefined, { height: 720, fps: 50 });
  const duplicate = named('c', name, undefined, { height: 720, fps: 50 }, 'p2');
  const otherFps = named('d', name, undefined, { height: 720, fps: 25 }, 'p2');
  expect(splitStationCopies(lead, [secondary, duplicate, otherFps])).toEqual({
    visible: [secondary, otherFps],
    hidden: [duplicate],
  });
});
// The panel listed every HD/FHD/RAW copy of one station as its own row.
it('collapses copies of one station into the best probed copy, by EPG id or name and country', () => {
  const rows = [
    named('1', 'UK: Sky Sports Main Event HD', 'SkySportsMainEvent.uk', { height: 720 }),
    named('2', 'UK: SKY SPORTS MAIN EVENT FHD', 'skysportsmainevent.uk', { height: 1080 }),
    named('3', 'NO: V Sport 1 HD', undefined, { status: 'dead' }),
    named('4', 'NO: V SPORT 1 [ᴿᴬᵂ]'),
    named('5', 'SE: V Sport 1 HD'),
    named('6', 'DK: V Sport 1 HD'),
    named('7', 'UK: V Sport 1 HD'),
  ];
  const stations = collapseStations(rows);
  expect(stations.map((s) => [s.row.channel.stream_id, s.variants.map((v) => v.channel.stream_id)])).toEqual([
    ['2', ['1']], ['3', ['4']], ['5', []], ['6', []], ['7', []],
  ]);
  expect(stationKey(rows[0])).toBe(stationKey(rows[1]));
});

// Review 2026-12-24: one EPG id on different stations merged them (regional feeds, a league channel and its parent).
it('keeps stations apart that share an EPG id but not a name', () => {
  const pairs: [string, string, string][] = [
    ['US: Fox Sports Harbor', 'US: Fox Sports Prime Ticket', 'FoxSports.us'],
    ['DE: Sky Sport', 'DE: Sky Sport Bundesliga', 'SkySport.de'],
    ['US: TNT', 'US: TNT West', 'TNT.us'],
  ];
  for (const [a, b, epg] of pairs) {
    expect(collapseStations([named('a', a, epg), named('b', b, epg.toLowerCase())]), `${a} / ${b}`).toHaveLength(2);
  }
  expect(collapseStations([named('a', 'US: TNT [HD]', 'TNT.us'), named('b', 'US: TNT FHD', 'tnt.us')])).toHaveLength(1);
});

// Typical provider labels can give one station several spellings.
it('merges the provider spellings of one station', () => {
  const pairs: [string, string][] = [
    ['NO: V SPORT PREMIER LEAGUE [ᴿᴬᵂ]', 'NO V SPORT PREMIER LEAGUE [ⱽᴵᴾ]'],
    ['UK: SKY SPORT MAIN EVENT', 'UK: SKY SPORTS MAIN EVENT'],
    ['UK: SKY SPORTS PL', 'UK: SKY SPORTS PREMIER LEAGUE'],
    ['NO: VIAPLAY V SPORT +', 'NO: V SPORT +'],
    ['NO: TV2 SPORT 1', 'NO: TV 2 SPORT 1'],
    ['UK: TNT SPORT 1', 'UK: TNT SPORTS 1'],
  ];
  for (const [a, b] of pairs) {
    expect(collapseStations([named('a', a), named('b', b)]), `${a} / ${b}`).toHaveLength(1);
  }
});

// A leftover "&" from "4K & 3840P" kept this copy as its own row.
it('groups a copy whose quality tags are joined by "&"', () => {
  const vip = { ...named('v', 'VIP: SKY SPORTS MAIN EVENT 4K & 3840P'), categoryLabel: 'UK| Vista SPORTS' };
  const uk = { ...named('u', 'UK: SKY SPORTS MAIN EVENT FHD'), categoryLabel: 'UK| Vista SPORTS' };
  expect(stationKey(vip)).toBe(stationKey(uk));
  expect(collapseStations([uk, vip])).toHaveLength(1);
  expect(stationKey(named('a', 'UK: SPORT & NEWS'))).not.toBe(stationKey(named('b', 'UK: SPORT NEWS')));
});

it('keeps different stations apart under the spelling rules', () => {
  const pairs: [string, string][] = [
    ['NO: V SPORT PREMIER LEAGUE', 'SE: V SPORT PREMIER LEAGUE'],
    ['NO V SPORT PREMIER LEAGUE', 'NO V SPORT PREMIER LEAGUE 1'],
    ['NO: V SPORT', 'NO: V SPORT +'],
    ['NO: VIAPLAY V SPORT +', 'NO: V SPORT 1'],
    ['NO: V SPORT', 'NO: VIAPLAY V SPORT 1'],
    ['DE: SKY SPORT', 'DE: SKY SPORT BUNDESLIGA'],
    ['DE: SKY SPORT PREMIER LEAGUE', 'UK: SKY SPORTS PREMIER LEAGUE'],
    ['NZ: SKY SPORT PREMIER LEAGUE', 'NZ: SKY SPORTS PREMIER LEAGUE'],
    ['UK: SKY SPORTS PL', 'UK: SKY SPORTS PREMIER LEAGUE 1'],
    ['UK: SKY SPORTS', 'UK: SKY SPORTS PL'],
    ['NO: TV2 SPORT 1', 'NO: TV 2 SPORT 2'],
    ['NO: TV2 SPORT 1', 'DK: TV 2 SPORT 1'],
    ['UK: TNT SPORT 1', 'UK: TNT SPORTS 2'],
    ['CL: TNT SPORT', 'UK: TNT SPORTS'],
  ];
  for (const [a, b] of pairs) {
    expect(collapseStations([named('a', a), named('b', b)]), `${a} / ${b}`).toHaveLength(2);
  }
});

// Probe & rank switched a manual order to quality and threw the user's order away.
it('Probe & rank keeps a manual order and switches the others to quality', () => {
  expect(orderAfterRank('manual')).toBe('manual');
  expect(orderAfterRank('name')).toBe('quality');
});

// Probe & rank probed the list in its stored order, so the filtered rows on screen waited behind hidden ones.
it('probes the visible rows first, one copy per station, then their other copies, then hidden rows', () => {
  const visible = [named('a1', 'UK: TNT Sports 1 HD'), named('a2', 'UK: TNT Sports 1 FHD'), named('b', 'UK: Sky Sports F1')];
  const hidden = named('h', 'NO: TV 2 Sport 1');
  expect(probeOrder(visible, [hidden, ...visible]).map((r) => r.channel.stream_id)).toEqual(['a1', 'b', 'a2', 'h']);
});

it('Play best picks the best alive row of the first group that has one', () => {
  const showing = [row('dead', {}, { status: 'dead' }), row('waiting')];
  const might = [row('sd', {}, { height: 576 }), row('hd', {}, { height: 1080 })];
  expect(bestPlayableRow([showing, might])?.channel.stream_id).toBe('hd');
  expect(bestPlayableRow([showing])).toBeUndefined();
});

// Review 2026-12-26: open copies closed when a probe made another copy the station's lead row.
it('keeps the key of a station when another copy becomes its best row', () => {
  const copies = (probed?: string) => ['a', 'b'].map((id) => named(id, 'UK: Sky Sports F1 HD', undefined, id === probed ? { height: 1080 } : { status: 'dead' }));
  const [before] = collapseStations(copies('a'));
  const [after] = collapseStations(copies('b'));
  expect([before.row.channel.stream_id, after.row.channel.stream_id]).toEqual(['a', 'b']);
  expect(before.key).toBeTruthy();
  expect(after.key).toBe(before.key);
});

it('shows the copies of one club channel as one station, whatever league prefix they have', () => {
  const club = (id: string, name: string, matchReason: string) => ({ ...named(id, name), matchReason });
  const stations = collapseStations([
    club('a', 'EFL: MILLWALL FHD', 'Club channel: Millwall'), club('b', 'CHAMPIONSHIP: MILLWALL FC HD', 'Club channel: Millwall'),
    club('c', 'EFL: SWANSEA', 'Club channel: Swansea City'),
  ]);
  expect(stations.map((s) => [s.row, ...s.variants].map((r) => r.channel.stream_id))).toEqual([['a', 'b'], ['c']]);
});
