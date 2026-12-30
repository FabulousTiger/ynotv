import { bucketOf, effectiveVideoBitrate, sortByProbe } from './probeRank';
import type { StoredChannel } from '../db';
import type { ProbeChannelResult } from './stream-probe';
import { channelTag, LANGUAGE_GROUPS, languageGroup, parseChannelLabel, SUPERSCRIPT } from './sports/channelLabels';
import { foldName } from './sports/teamNames';
import { BROADCASTERS } from './sports/broadcasters';

export type MatchKind = 'live' | 'upcoming' | 'name';
export type GroupMode = 'none' | 'provider' | 'category' | 'event';
export type OrderMode = 'quality' | 'manual' | 'name' | 'source';

export interface SearchRow {
  channel: StoredChannel;
  key: string;
  sourceId: string;
  providerName: string;
  categoryLabel: string;
  name: string;
  match: MatchKind;
  matchStartMs?: number;
  eventTitle?: string;
  matchedProgramTitle?: string;
  matchedProgramEndMs?: number;
  nowProgramTitle?: string;
  nowProgramStartMs?: number;
  nextProgramTitle?: string;
  nextProgramStartMs?: number;
  official?: boolean;
  probe?: ProbeChannelResult;
  /** Set when a match card's Search found the channel: which group, why, and its place before probing. */
  matchGroup?: 'showing' | 'might';
  matchReason?: string;
  matchRank?: number;
  language?: string;
  region?: string;
}

export type RowStatus = 'alive' | 'dead' | 'waiting';

export interface Filters {
  providers?: Set<string>;
  match?: Set<MatchKind>;
  status?: Set<RowStatus>;
  minFps?: number;
  minHeight?: number;
  categories?: Set<string>;
  officialOnly?: boolean;
}

interface RowGroup {
  id: string;
  label: string;
  rows: SearchRow[];
}

export function statusOf(row: SearchRow): RowStatus {
  const bucket = row.probe ? bucketOf(row.probe) : 'pending';
  if (bucket === 'ranked') return 'alive';
  return bucket === 'dead' ? 'dead' : 'waiting';
}

export function filterRows(rows: SearchRow[], filters: Filters): SearchRow[] {
  const { providers, match, status, minFps, minHeight, categories, officialOnly } = filters;
  return rows.filter((row) =>
    (!providers?.size || providers.has(row.sourceId)) &&
    (!match?.size || match.has(row.match)) &&
    (!status?.size || status.has(statusOf(row))) &&
    (!minFps || (row.probe?.fps ?? 0) >= minFps) &&
    (!minHeight || (row.probe?.height ?? 0) >= minHeight) &&
    (!categories?.size || categories.has(row.categoryLabel)) &&
    (!officialOnly || row.official === true)
  );
}

export function orderRows(rows: SearchRow[], order: OrderMode, manual?: string[]): SearchRow[] {
  switch (order) {
    case 'name':
      return [...rows].sort((a, b) => a.name.localeCompare(b.name));
    case 'source':
      return [...rows].sort((a, b) => a.providerName.localeCompare(b.providerName) || a.name.localeCompare(b.name));
    case 'manual': {
      const positions = new Map<string, number>();
      manual?.forEach((key, index) => {
        if (!positions.has(key)) positions.set(key, index);
      });
      const listed = rows.filter((row) => positions.has(row.key));
      listed.sort((a, b) => positions.get(a.key)! - positions.get(b.key)!);
      const unlisted = rows.filter((row) => !positions.has(row.key));
      return [...listed, ...orderRows(unlisted, 'quality')];
    }
    case 'quality':
      return sortByProbe(rows, (row) => row.probe, (a, b, first, second) =>
        (second.height ?? 0) - (first.height ?? 0) ||
        (second.fps ?? 0) - (first.fps ?? 0) ||
        languagePreference(a) - languagePreference(b) ||
        (effectiveVideoBitrate(second) ?? 0) - (effectiveVideoBitrate(first) ?? 0) ||
        (a.matchRank ?? 99) - (b.matchRank ?? 99) ||
        a.name.localeCompare(b.name));
  }
}

export function rowChannelTag(row: Pick<SearchRow, 'channel' | 'categoryLabel' | 'language' | 'region'>) {
  const category = row.categoryLabel || undefined;
  const tag = channelTag(parseChannelLabel(row.channel.name, category, row.channel.epg_channel_id), category);
  return { language: row.language ?? tag.language, region: row.region ?? tag.region };
}

function languagePreference(row: SearchRow): number {
  const group = languageGroup(rowChannelTag(row).language);
  return group ? LANGUAGE_GROUPS.indexOf(group) : LANGUAGE_GROUPS.length;
}

const QUALITY_HINTS = new Map([
  ['8k', 4320], ['4k', 2160], ['uhd', 2160], ['3840p', 2160], ['fhd', 1080], ['hd', 720], ['sd', 480],
]);

export function rowQualityHint(name: string): number {
  return Math.max(0, ...name.normalize('NFKD').toLowerCase().split(/\W+/)
    .map((word) => QUALITY_HINTS.get(word) ?? (/^\d{3,4}p$/.test(word) ? Number.parseInt(word, 10) : 0)));
}

function cleanStationTitle(name: string): string {
  return name.replace(SUPERSCRIPT, ' ')
    .replace(/\b(?:vip|raw|8k|4k|uhd|fhd|hd|sd|\d{3,4}p|\d{2,3}\s*fps)\b/gi, '')
    .replace(/\[\s*\]|\(\s*\)|\*?\bMULTI\b\*?|◉/gi, '')
    .replace(/^\s*[:|]\s*|\s*[:|&/-]\s*$/g, '').replace(/\s+/g, ' ').trim();
}

const stationPrefixes = [...new Set(BROADCASTERS.flatMap((station) => [foldName(station.name), ...station.channelPatterns]))];

function eventStation(row: SearchRow): { title: string; event?: string } | undefined {
  const raw = row.name.replace(SUPERSCRIPT, ' ');
  const timed = /\b\d{1,2}:\d{2}\b/;
  const ppv = /\b(?:ppv|events?)\b/i.test(row.categoryLabel);
  const eventPrefix = /^\s*(?:live|next)\s*\|\s*/i;
  if (!timed.test(raw) && !eventPrefix.test(raw) && !ppv) return;

  const tail = /(?:\||:)\s*((?:[A-Z]{2,3}\s*:\s*)?[\p{L}][^|:]*)$/u.exec(raw);
  if (tail && (timed.test(raw) || eventPrefix.test(raw))) {
    const title = cleanStationTitle(tail[1]);
    const { base, dates } = parseChannelLabel(title);
    const station = stationPrefixes.some((prefix) => base === prefix || base.startsWith(prefix + ' '));
    if (station && !dates.length && !/^\s*(?:live|next)\s*$/i.test(raw.slice(0, tail.index))) {
      return { title };
    }
  }
  const stationPrefix = /^\s*([\p{L}]+\s+\d+)\s*:\s*\d{1,2}:\d{2}/u.exec(raw);
  if (stationPrefix) return { title: stationPrefix[1] };
  if (!ppv || (!timed.test(raw) && !eventPrefix.test(raw) && !/\b(?:vs?\.?|versus)\s/i.test(raw))) return;
  const category = cleanStationTitle(row.categoryLabel
    .replace(/^\s*(?:[A-Z]{2,3}\s*[|:]|norway|denmark|sweden|finland|netherlands)\s*/i, '')
    .replace(/\b(?:ppv|events?|bk\d*)\b/gi, '')) || row.categoryLabel;
  const { region } = rowChannelTag(row);
  const brand = category.replace(/^viaplay$/i, 'Viaplay').replace(/^dazn$/i, 'DAZN').replace(/^max$/i, 'Max');
  const fields = raw.replace(eventPrefix, '').split('|');
  const event = fields.find((field) => /\b(?:vs?\.?|versus|x)\s/i.test(field)) ?? fields[0];
  const country = region ?? /\(([A-Z]{2})\)/.exec(raw)?.[1];
  return { title: [brand, country?.toUpperCase()].filter(Boolean).join(' '), event };
}

export function rowTitle(row: SearchRow): string {
  return eventStation(row)?.title ?? (cleanStationTitle(row.name) || row.name);
}

export function rowProgramme(row: SearchRow, title: string): string | undefined {
  const candidates = [row.matchedProgramTitle, row.eventTitle, row.nowProgramTitle, row.nextProgramTitle];
  return candidates.find((program) => program && foldName(cleanStationTitle(program)) !== foldName(title));
}

/** Order after Probe & rank: by quality, except a manual order the user set stays. */
export function orderAfterRank(order: OrderMode): OrderMode {
  return order === 'manual' ? 'manual' : 'quality';
}

export function groupRows(rows: SearchRow[], mode: GroupMode): RowGroup[] {
  if (mode === 'none') return [{ id: 'all', label: '', rows: [...rows] }];

  const groups = new Map<string, RowGroup>();
  for (const row of rows) {
    let id: string;
    let label: string;
    switch (mode) {
      case 'provider':
        id = row.sourceId;
        label = row.providerName;
        break;
      case 'category':
        id = label = row.categoryLabel;
        break;
      case 'event': {
        const minute = row.matchStartMs === undefined ? null : Math.floor(row.matchStartMs / 60_000);
        label = row.eventTitle ?? '';
        id = JSON.stringify([minute, label]);
        break;
      }
    }
    const group = groups.get(id);
    if (group) group.rows.push(row);
    else groups.set(id, { id, label, rows: [row] });
  }
  return [...groups.values()];
}

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function manualKey(query: string, scope: string, group: GroupMode, groupId: string): string {
  return JSON.stringify([normalize(query), normalize(scope), group, normalize(groupId)]);
}

export function mergeManualOrder(saved: string[], visibleOrder: string[]): string[] {
  const visible = new Set(visibleOrder);
  const savedKeys = new Set(saved);
  const reordered = visibleOrder.filter((key) => savedKeys.has(key));
  let nextVisible = 0;
  const merged = saved.map((key) => visible.has(key) ? reordered[nextVisible++] : key);
  return [...merged, ...visibleOrder.filter((key) => !savedKeys.has(key))];
}

export function pinFirst(order: string[], pinned: Set<string>): string[] {
  return [...order.filter((key) => pinned.has(key)), ...order.filter((key) => !pinned.has(key))];
}

export function moveManualRow(saved: string[], visible: string[], key: string, target: number): string[] {
  const from = visible.indexOf(key);
  if (from < 0 || target < 0 || target >= visible.length || from === target) return saved;
  const next = [...visible];
  next.splice(from, 1);
  next.splice(target, 0, key);
  return mergeManualOrder(mergeManualOrder(saved, visible), next);
}

// One key per station: name without quality tags plus country (NO, SE, DK, UK copies stay apart). The EPG id
// only helps find the country: providers share one id across feeds (Fox Sports regionals, TNT West).
export function stationKey(row: SearchRow): string {
  // Providers write different leagues before one club, so its copies are grouped by the club.
  if (row.matchReason?.startsWith('Club channel: ')) return `club|${row.matchReason}`;
  const event = eventStation(row);
  if (event?.event) return `event|${foldName(event.title)}|${foldName(event.event)}`;
  const label = parseChannelLabel(event?.title ?? (row.channel.name || row.name), row.categoryLabel || undefined, row.channel.epg_channel_id);
  let country = row.region || label.regions[0] || '';
  // "4K & 3840P": the parser drops the last tag, so "4k and" is left at the end.
  let base = (label.base || duplicateMergeKey(row)).replace(/(?: (?:4k|8k|uhd|fhd|hd|sd|raw|\d{3,4}p))+ (?:and|&)$/, '');
  // Provider spellings of one station. "NO V SPORT" keeps its prefix when the category does not name Norway.
  if (/^no (viaplay )?v sport\b/.test(base) && (!country || country === 'no')) {
    base = base.slice(3);
    country = 'no';
  }
  base = base.replace(/^viaplay (?=v sport\b)/, '').replace(/^tv2\b/, 'tv 2').replace(/^tnt sport(?= |$)/, 'tnt sports');
  if (country === 'gb') base = base.replace(/^sky sport (?=.)/, 'sky sports ').replace(/^sky sports pl$/, 'sky sports premier league');
  return `name|${base}|${country}`;
}

export interface StationRow {
  /** stationKey of the copies; stays the same when a probe changes the best row. */
  key: string;
  row: SearchRow;
  /** The station's other copies, best first. */
  variants: SearchRow[];
}

/** Collapses copies of one station into its best probed copy, at the place of the station's first row. */
export function collapseStations(rows: SearchRow[], manual: readonly string[] = []): StationRow[] {
  const groups = new Map<string, SearchRow[]>();
  const saved = new Set(manual);
  for (const row of rows) {
    const key = stationKey(row);
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  return Array.from(groups, ([key, list]) => {
    if (list.length === 1) return { key, row: list[0], variants: [] };
    const best = list.find((row) => saved.has(row.key))
      ?? orderRows(list, 'quality').find((row) => statusOf(row) === 'alive') ?? list[0];
    return { key, row: best, variants: orderRows(list.filter((row) => row !== best), 'quality') };
  });
}

export function splitStationCopies(lead: SearchRow, copies: SearchRow[]) {
  const visible: SearchRow[] = [];
  const hidden: SearchRow[] = [];
  const qualityKey = (row: SearchRow) => JSON.stringify([row.probe?.height ?? 0, row.probe?.fps ?? 0]);
  const shown = new Set(statusOf(lead) === 'alive' ? [qualityKey(lead)] : []);
  for (const copy of copies) {
    const key = qualityKey(copy);
    if (statusOf(copy) === 'alive' && !shown.has(key)) {
      shown.add(key);
      visible.push(copy);
    } else {
      hidden.push(copy);
    }
  }
  return { visible, hidden };
}

/** Probe order: one copy per station of the visible rows (in their shown order), then their other copies, then the hidden rows. */
export function probeOrder(visible: SearchRow[], all: SearchRow[]): SearchRow[] {
  const stations = collapseStations(visible);
  const out = [...stations.map((s) => s.row), ...stations.flatMap((s) => s.variants)];
  const seen = new Set(out.map((row) => row.key));
  for (const row of all) {
    if (!seen.has(row.key)) {
      seen.add(row.key);
      out.push(row);
    }
  }
  return out;
}

/** The row "Play best" starts: the best alive row of the first group that has one (groups in shown order). */
export function bestPlayableRow(groups: SearchRow[][]): SearchRow | undefined {
  for (const rows of groups) {
    const best = orderRows(rows.filter((row) => statusOf(row) === 'alive'), 'quality')[0];
    if (best) return best;
  }
  return undefined;
}

export function duplicateMergeKey(row: SearchRow): string {
  const name = normalize(row.name)
    .replace(/^[a-z]{2}\s*[:|\-]\s+/, '')
    .replace(/\(\s*(?:hd|fhd|uhd|4k)\s*\)/g, ' ');
  return name.split(/\s+/).filter((token) => !/^(?:raw|hd|fhd|uhd|4k)$/.test(token)).join(' ').trim();
}
