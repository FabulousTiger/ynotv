import { bucketOf, sortByProbe } from './probeRank';
import type { StoredChannel } from '../db';
import type { ProbeChannelResult } from './stream-probe';
import { parseChannelLabel } from './sports/channelLabels';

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
      return [...listed, ...sortByProbe(unlisted, (row) => row.probe)];
    }
    case 'quality':
      // Equal quality falls back to the match evidence (probe name is only the last tie-break).
      return sortByProbe(rows, (row) => row.probe && row.matchRank !== undefined
        ? { ...row.probe, name: `${String(row.matchRank).padStart(3, '0')} ${row.probe.name}` } : row.probe);
  }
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
  const label = parseChannelLabel(row.channel.name || row.name, row.categoryLabel || undefined, row.channel.epg_channel_id);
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
export function collapseStations(rows: SearchRow[]): StationRow[] {
  const groups = new Map<string, SearchRow[]>();
  const order: string[] = [];
  for (const row of rows) {
    const key = stationKey(row);
    const list = groups.get(key);
    if (list) list.push(row);
    else {
      groups.set(key, [row]);
      order.push(key);
    }
  }
  return order.map((key) => {
    const list = groups.get(key)!;
    if (list.length === 1) return { key, row: list[0], variants: [] };
    const best = orderRows(list, 'quality').find((row) => statusOf(row) === 'alive') ?? list[0];
    return { key, row: best, variants: orderRows(list.filter((row) => row !== best), 'quality') };
  });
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
