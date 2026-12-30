import * as fc from 'fast-check';
import { expect, it } from 'vitest';
import { effectiveVideoBitrate } from '../probeRank';
import {
  filterRows, groupRows, mergeManualOrder, orderRows, statusOf,
  type Filters, type GroupMode, type MatchKind, type OrderMode, type SearchRow,
} from '../searchModel';
import type { ChannelProbeStatus } from '../stream-probe';

const providers = ['a', 'b', 'c'];
const categories = ['', 'Sports', 'News'];
const matches: MatchKind[] = ['live', 'upcoming', 'name'];
const statuses: ChannelProbeStatus[] = ['alive', 'dead', 'geoblocked', 'drm', 'placeholder', 'pending', 'probing'];
const row = fc.record({
  sourceId: fc.constantFrom(...providers),
  streamId: fc.integer({ min: 1, max: 8 }).map(String),
  name: fc.constantFrom('Alpha', 'Bravo', 'Charlie'),
  categoryLabel: fc.constantFrom(...categories),
  match: fc.constantFrom(...matches),
  matchStartMs: fc.option(fc.integer({ min: 0, max: 180_000 }), { nil: undefined }),
  eventTitle: fc.constantFrom(undefined, 'Match A', 'Match B'),
  official: fc.constantFrom(undefined, true, false),
  probe: fc.option(fc.record({
    status: fc.constantFrom(...statuses),
    height: fc.constantFrom(undefined, 480, 720, 1080),
    fps: fc.constantFrom(undefined, 25, 50),
    video_bitrate_kbps: fc.constantFrom(undefined, 90, 2000, 4000),
  }), { nil: undefined }),
}).map(({ streamId, probe, ...fields }): SearchRow => ({
  ...fields,
  channel: { source_id: fields.sourceId, stream_id: streamId, name: fields.name, category_ids: [], direct_url: '' },
  key: `${fields.sourceId}::${streamId}`,
  providerName: fields.sourceId === 'a' ? 'Provider A' : 'Provider B',
  probe: probe && { ...probe, source_id: fields.sourceId, stream_id: streamId, name: fields.name, url: '' },
}));

const filters: fc.Arbitrary<Filters> = fc.record({
  providers: fc.option(fc.subarray(providers).map((values) => new Set(values)), { nil: undefined }),
  categories: fc.option(fc.subarray(categories).map((values) => new Set(values)), { nil: undefined }),
  match: fc.option(fc.subarray(matches).map((values) => new Set(values)), { nil: undefined }),
  status: fc.option(fc.subarray(['alive', 'dead', 'waiting'] as const).map((values) => new Set(values)), { nil: undefined }),
  minFps: fc.constantFrom(undefined, 0, 25, 50),
  minHeight: fc.constantFrom(undefined, 0, 480, 1080),
  officialOnly: fc.constantFrom(undefined, true, false),
});

const order = fc.constantFrom<OrderMode>('quality', 'manual', 'name', 'source');
const grouping = fc.constantFrom<GroupMode>('none', 'provider', 'category', 'event');

function indexes(input: SearchRow[], output: SearchRow[]): number[] {
  return output.map((item) => input.indexOf(item));
}

it('orders filtered rows as a stable permutation including equal keys', () => {
  fc.assert(fc.property(row, fc.array(row), filters, order, fc.array(fc.nat(30)), (first, rows, active, mode, picks) => {
    const twin = { ...first };
    const input = filterRows([first, ...rows, twin], active);
    const manual = picks.map((index) => input[index]?.key ?? 'missing');
    const output = orderRows(input, mode, manual);
    expect(indexes(input, output).sort((a, b) => a - b)).toEqual(input.map((_, index) => index));
    if (input.includes(first)) expect(output.indexOf(first)).toBeLessThan(output.indexOf(twin));
  }));
});

it('sorts arbitrary quality inputs by status, resolution, fps, bitrate and name', () => {
  fc.assert(fc.property(fc.array(row), (rows) => {
    const ranked = rows.filter((item) => statusOf(item) === 'alive').sort((a, b) =>
      (b.probe?.height ?? 0) - (a.probe?.height ?? 0) ||
      (b.probe?.fps ?? 0) - (a.probe?.fps ?? 0) ||
      (effectiveVideoBitrate(b.probe!) ?? 0) - (effectiveVideoBitrate(a.probe!) ?? 0) ||
      a.name.localeCompare(b.name));
    expect(orderRows(rows, 'quality')).toEqual([
      ...ranked, ...rows.filter((item) => statusOf(item) === 'waiting'), ...rows.filter((item) => statusOf(item) === 'dead'),
    ]);
  }));
});

it('filters idempotently and preserves a subsequence of the original rows', () => {
  fc.assert(fc.property(fc.array(row), filters, (rows, active) => {
    const filtered = filterRows(rows, active);
    expect(filterRows(filtered, active)).toEqual(filtered);
    const positions = indexes(rows, filtered);
    expect(positions.every((index, i) => index > (positions[i - 1] ?? -1))).toBe(true);
  }));
});

it('partitions all rows exactly once and preserves row order within groups', () => {
  fc.assert(fc.property(fc.array(row), grouping, (rows, mode) => {
    const groups = groupRows(rows, mode);
    const positions = groups.map((group) => indexes(rows, group.rows));
    expect(positions.flat().sort((a, b) => a - b)).toEqual(rows.map((_, index) => index));
    for (const group of positions) {
      expect(group.every((index, i) => index > (group[i - 1] ?? -1))).toBe(true);
    }
  }));
});

it('retains hidden keys in their slots and round-trips the saved order', () => {
  fc.assert(fc.property(fc.uniqueArray(fc.string()).chain((saved) => fc.tuple(
    fc.constant(saved), fc.shuffledSubarray(saved), fc.uniqueArray(fc.string()),
  )), ([saved, visible, extras]) => {
    const visibleKeys = new Set(visible);
    const newKeys = extras.filter((key) => !saved.includes(key));
    const merged = mergeManualOrder(saved, [...newKeys, ...visible]);
    expect(merged.slice(0, saved.length).filter((key) => visibleKeys.has(key))).toEqual(visible);
    expect(merged.slice(saved.length)).toEqual(newKeys);
    saved.forEach((key, index) => {
      if (!visibleKeys.has(key)) expect(merged[index]).toBe(key);
    });
    expect(mergeManualOrder(saved, saved.filter((key) => visibleKeys.has(key)))).toEqual(saved);
  }));
});
