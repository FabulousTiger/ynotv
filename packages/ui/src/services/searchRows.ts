import type { StoredChannel, StoredProgram } from '../db';
import { cacheKey } from './probeCache';
import { mergeAllMatches } from './searchMerge';
import type { SearchRow } from './searchModel';
import type { ProbeChannelResult } from './stream-probe';
import { parseChannelLabel } from './sports/channelLabels';

type Program = Pick<StoredProgram, 'id' | 'title' | 'start' | 'end'>;

interface SearchRowsOptions {
  nameChannels: StoredChannel[];
  programEntries: { channel: StoredChannel; programs: Program[] }[];
  nowMs: number;
  probeLookup: (channel: StoredChannel) => ProbeChannelResult | undefined;
  providerName: (sourceId: string) => string | null;
  categoryLabel: (channel: StoredChannel) => string | null;
  schedules?: ReadonlyMap<string, readonly Program[]>;
}

/** Provider list headings ("##### UK SPORTS #####", "===== NO ====="), never a playable channel. */
export function isSeparatorName(name: string | null | undefined): boolean {
  if (!name) return false;
  return /[#=]{4,}/.test(name) || parseChannelLabel(name).kind === 'separator';
}

const toMs =(date: Date | string) => date instanceof Date ? date.getTime() : new Date(date).getTime();
const byStart = (a: Program, b: Program) => toMs(a.start) - toMs(b.start);

export function buildSearchRows({
  nameChannels, programEntries, nowMs, probeLookup, providerName, categoryLabel, schedules,
}: SearchRowsOptions): SearchRow[] {
  const matches = new Map<string, Program[]>();
  for (const { channel, programs } of programEntries) {
    const list = matches.get(channel.stream_id);
    if (list) list.push(...programs);
    else matches.set(channel.stream_id, [...programs]);
  }

  return mergeAllMatches({ nameChannels, programEntries, nowMs, lookup: probeLookup, sort: 'smart' })
    .filter(({ channel }) => !isSeparatorName(channel.name) && !isSeparatorName(channel.alias))
    .map(({ channel, group, matchedProgramIds }) => {
      const matchedIds = new Set(matchedProgramIds);
      const matched = (matches.get(channel.stream_id) ?? []).filter((p) => matchedIds.has(p.id)).sort(byStart);
      const liveMatch = matched.find((p) => toMs(p.start) <= nowMs);
      const upcomingMatch = matched.find((p) => toMs(p.start) > nowMs);
      const programme = liveMatch ?? upcomingMatch;
      const schedule = schedules?.get(channel.stream_id) ?? [];
      const now = liveMatch ?? schedule.find((p) => toMs(p.start) <= nowMs && toMs(p.end) > nowMs);
      const next = upcomingMatch ?? schedule.filter((p) => toMs(p.start) > nowMs).sort(byStart)[0];
      return {
        channel,
        key: cacheKey(channel.source_id, channel.stream_id),
        sourceId: channel.source_id,
        name: channel.alias || channel.name,
        match: group,
        matchStartMs: programme && toMs(programme.start),
        eventTitle: programme?.title,
        matchedProgramTitle: programme?.title,
        matchedProgramEndMs: programme && toMs(programme.end),
        nowProgramTitle: now?.title,
        nowProgramStartMs: now && toMs(now.start),
        nextProgramTitle: next?.title,
        nextProgramStartMs: next && toMs(next.start),
        probe: probeLookup(channel),
        providerName: providerName(channel.source_id) ?? channel.source_name ?? '',
        categoryLabel: categoryLabel(channel) ?? '',
      };
    });
}
