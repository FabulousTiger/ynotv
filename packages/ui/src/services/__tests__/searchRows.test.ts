import { expect, it } from 'vitest';
import type { StoredChannel } from '../../db';
import { categoryLabelFor } from '../categoryLabel';
import { buildSearchRows } from '../searchRows';
import type { ProbeChannelResult } from '../stream-probe';

const nowMs = 60_000;
const channel: StoredChannel = {
  stream_id: 'one', source_id: 'p1', name: 'Original', alias: 'Alias', category_ids: ['sports'], direct_url: '',
};
const probe: ProbeChannelResult = {
  stream_id: 'one', source_id: 'p1', name: 'Original', url: '', status: 'alive', height: 1080,
};
const options = {
  nowMs, nameChannels: [], programEntries: [],
  probeLookup: () => probe,
  providerName: (sourceId: string) => sourceId === 'p1' ? 'Provider A' : null,
  categoryLabel: (ch: StoredChannel) => categoryLabelFor(ch, new Map([['p1_sports', 'Sports']])),
};
const program = (id: string, start: number, end: number) => ({
  id, title: id, start: new Date(start), end: new Date(end).toISOString(),
});

it('dedupes name and programme matches and prefers the live match over upcoming', () => {
  const rows = buildSearchRows({
    ...options,
    nameChannels: [channel, channel],
    programEntries: [
      { channel, programs: [program('Upcoming game', 100_000, 200_000)] },
      { channel, programs: [program('Live game', 30_000, 100_000), program('Ended game', 0, nowMs)] },
    ],
  });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    channel, key: 'p1::one', name: 'Alias', match: 'live', matchStartMs: 30_000, eventTitle: 'Live game',
    matchedProgramTitle: 'Live game', matchedProgramEndMs: 100_000, nextProgramTitle: 'Upcoming game',
  });
});

// Provider list headings matched "sports" searches and showed up as dead rows to probe.
it('never lists separator rows (#####, =====) as results', () => {
  const sep = (id: string, name: string): StoredChannel => ({ ...channel, stream_id: id, name, alias: undefined });
  const rows = buildSearchRows({
    ...options,
    nameChannels: [sep('s1', '##### UK SPORTS #####'), sep('s2', '===== NO SPORT ====='), sep('s3', 'NO: ##### SPORTS'), channel],
  });
  expect(rows.map((r) => r.channel.stream_id)).toEqual(['one']);
});

it('uses the earliest upcoming match for the event and start time', () => {
  const rows = buildSearchRows({
    ...options,
    programEntries: [{ channel, programs: [program('Later', 200_000, 300_000), program('Soon', 70_000, 80_000)] }],
  });
  expect(rows[0]).toMatchObject({ match: 'upcoming', eventTitle: 'Soon', matchStartMs: 70_000 });
});

it('labels name-only rows and uses schedules for hover detail without creating event matches', () => {
  const [row] = buildSearchRows({
    ...options, nameChannels: [channel],
    schedules: new Map([['one', [program('On now', 0, 90_000), program('After', 90_000, 100_000)]]]),
  });
  expect(row).toMatchObject({
    match: 'name', providerName: 'Provider A', categoryLabel: 'Sports', probe,
    nowProgramTitle: 'On now', nextProgramTitle: 'After',
  });
  expect(row.eventTitle).toBeUndefined();
  expect(row.matchStartMs).toBeUndefined();
});

it('returns no rows for empty inputs', () => {
  expect(buildSearchRows(options)).toEqual([]);
});
