// Rows a match card's Search puts into the Search & probe panel: "Showing this match" (the user's
// linked channels, guide titles naming both teams, then TV listings taken as fact) and "Might show it"
// (other channels of a listed broadcaster, rights holders, one-team guide hits). Pure.

import type { StoredChannel } from '../../db';
import type { SearchRow } from '../searchModel';
import type { MatchEvidence, RankedChannel } from './streamRanking';
import { channelLanguage, parseChannelLabel } from './channelLabels';

export type MatchGroup = 'showing' | 'might';

export interface MatchPanelRow {
  channel: StoredChannel;
  group: MatchGroup;
  /** Lower comes first inside the group, before any probing. */
  rank: number;
  reason: string;
  language?: string;
  region?: string;
  /** Guide programme that matched, shown on the row. */
  programTitle?: string;
}

// Evidence order: guide naming the match first, then listings (fact even when the guide is generic).
const ORDER: Record<MatchEvidence, { group: MatchGroup; rank: number } | null> = {
  epg: { group: 'showing', rank: 1 },
  listed: { group: 'showing', rank: 2 },
  listedGuideDiffers: { group: 'showing', rank: 3 },
  name: { group: 'showing', rank: 4 },
  family: { group: 'might', rank: 5 },
  rights: { group: 'might', rank: 6 },
  epgOne: { group: 'might', rank: 7 },
  legacy: null,
};

export interface LinkedChannel {
  channel: StoredChannel;
  teamName: string;
}

/** Linked channels first, then ranked channels by evidence; each channel once, plain name hits left out. */
export function buildMatchPanelRows(linked: LinkedChannel[], ranked: RankedChannel[]): MatchPanelRow[] {
  const out: MatchPanelRow[] = [];
  const seen = new Set<string>();
  for (const { channel, teamName } of linked) {
    if (seen.has(channel.stream_id)) continue;
    seen.add(channel.stream_id);
    out.push({ channel, group: 'showing', rank: 0, reason: `Linked: ${teamName}`, ...languageOf(channel) });
  }
  const rest: (MatchPanelRow & { score: number; index: number })[] = [];
  let index = 0;
  for (const lead of ranked) {
    if (!lead.evidence) continue;
    const order = ORDER[lead.evidence];
    if (!order) continue;
    // The folded quality/provider copies follow their lead row, so the panel can expand and probe them.
    for (const r of [lead, ...(lead.copies ?? [])]) {
      if (seen.has(r.stream_id)) continue;
      seen.add(r.stream_id);
      const { matchScore, matchReason, language, region, variantCount: _v, copies: _c, languageReserve: _l, evidence: _e, matchTitle, ...channel } = r;
      rest.push({
        channel: channel as StoredChannel, group: order.group, rank: order.rank,
        reason: matchReason || '', language, region: region ?? lead.region, score: lead.matchScore ?? 0, index: index++, programTitle: matchTitle,
      });
    }
  }
  rest.sort((a, b) => a.rank - b.rank || b.score - a.score || a.index - b.index);
  return [...out, ...rest.map(({ score: _s, index: _i, ...row }) => row)];
}

function languageOf(channel: StoredChannel, categoryName?: string): { language?: string; region?: string } {
  const label = parseChannelLabel(channel.name, categoryName, channel.epg_channel_id);
  return { language: channelLanguage(label, categoryName), region: label.regions[0] };
}

/** Language of a plain search row, read from its name, category and EPG id. */
export function rowLanguage(row: Pick<SearchRow, 'channel' | 'categoryLabel' | 'language'>): string | undefined {
  return row.language ?? languageOf(row.channel, row.categoryLabel || undefined).language;
}

// Match rows go on top; a channel the text search found too keeps its programme details.
export function mergeMatchRows(
  searchRows: SearchRow[],
  matchRows: MatchPanelRow[],
  toRow: (channel: StoredChannel) => SearchRow
): SearchRow[] {
  if (matchRows.length === 0) return searchRows;
  const byKey = new Map(searchRows.map((row) => [row.channel.stream_id, row]));
  const used = new Set<string>();
  const top: SearchRow[] = [];
  for (const m of matchRows) {
    if (used.has(m.channel.stream_id)) continue;
    used.add(m.channel.stream_id);
    const base = byKey.get(m.channel.stream_id) ?? toRow(m.channel);
    top.push({
      ...base, matchGroup: m.group, matchReason: m.reason, matchRank: m.rank, language: m.language ?? base.language, region: m.region ?? base.region,
      matchedProgramTitle: base.matchedProgramTitle ?? m.programTitle,
    });
  }
  return [...top, ...searchRows.filter((row) => !used.has(row.channel.stream_id))];
}
