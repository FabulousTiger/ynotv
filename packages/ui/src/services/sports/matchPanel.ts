// Rows a match card's Search puts into the Search & probe panel: "Showing this match" (the user's
// linked channels, guide titles naming both teams, then TV listings taken as fact) and "Might show it"
// (the clubs' own channels, other channels of a listed broadcaster, rights holders, one-team guide hits). Pure.

import type { StoredChannel } from '../../db';
import type { SearchRow } from '../searchModel';
import type { MatchEvidence, RankedChannel } from './streamRanking';
import { channelTag, languageGroup, parseChannelLabel, type LanguageGroup } from './channelLabels';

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
  club: { group: 'might', rank: 5 },
  family: { group: 'might', rank: 6 },
  rights: { group: 'might', rank: 7 },
  epgOne: { group: 'might', rank: 8 },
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
      const { matchScore, matchReason, language, region, variantCount: _v, copies: _c, languageReserve: _l, evidence, matchTitle, guideOtherMatch, ...channel } = r;
      // Each copy is classified on its own evidence; a copy whose own guide shows another match is only "might",
      // also when the lead's guide differs too. Another sport on the whole station keeps the listing in "showing".
      const own = (evidence && ORDER[evidence]) || { group: 'might' as MatchGroup, rank: ORDER.epgOne!.rank + 1 };
      const contradicts = evidence === 'listedGuideDiffers' && (Boolean(guideOtherMatch) || lead.evidence !== 'listedGuideDiffers');
      rest.push({
        channel: channel as StoredChannel, group: contradicts ? 'might' : own.group, rank: own.rank,
        reason: matchReason || '', language, region: region ?? lead.region, score: matchScore ?? lead.matchScore ?? 0, index: index++, programTitle: matchTitle,
      });
    }
  }
  rest.sort((a, b) => a.rank - b.rank || b.score - a.score || a.index - b.index);
  return [...out, ...rest.map(({ score: _s, index: _i, ...row }) => row)];
}

function languageOf(channel: StoredChannel, categoryName?: string): { language?: string; region?: string } {
  const { language, region } = channelTag(parseChannelLabel(channel.name, categoryName, channel.epg_channel_id), categoryName);
  return { language, region };
}

/** Language of a plain search row, read from its name, category and EPG id. */
export function rowLanguage(row: Pick<SearchRow, 'channel' | 'categoryLabel' | 'language'>): string | undefined {
  return row.language ?? languageOf(row.channel, row.categoryLabel || undefined).language;
}

/** Language chip filter: linked rows stay, and match rows of unknown language (it may be the user's); other languages go. */
export function keepRowForLanguages(
  row: Pick<SearchRow, 'channel' | 'categoryLabel' | 'language' | 'matchGroup' | 'matchRank'>,
  groups: readonly LanguageGroup[],
): boolean {
  if (groups.length === 0) return true;
  if (row.matchGroup && row.matchRank === 0) return true;
  const language = rowLanguage(row);
  if (language === undefined) return Boolean(row.matchGroup);
  const group = languageGroup(language);
  return group !== undefined && groups.includes(group);
}

/** The old probe dialog's list: the match's channels first, then the text search's, each channel once. */
export function matchChannelsFirst(matchRows: MatchPanelRow[], channels: StoredChannel[]): StoredChannel[] {
  const seen = new Set<string>();
  return [...matchRows.map((row) => row.channel), ...channels].filter((ch) => !seen.has(ch.stream_id) && Boolean(seen.add(ch.stream_id)));
}

// A football match with stoppage time and half-time; long enough for "Airing now" during the game.
const MATCH_LENGTH_MS = 2 * 60 * 60 * 1000;

/** Airing now or upcoming, read from the kick-off; 'name' once the match is over or without a kick-off. */
export function kickoffMatchKind(kickoffMs: number | undefined, nowMs: number): SearchRow['match'] {
  if (kickoffMs === undefined || !Number.isFinite(kickoffMs)) return 'name';
  if (nowMs < kickoffMs) return 'upcoming';
  return nowMs < kickoffMs + MATCH_LENGTH_MS ? 'live' : 'name';
}

// Match rows go on top; a channel the text search found too keeps its programme details.
// With a kick-off, rows that only matched by name are marked airing or upcoming from it.
export function mergeMatchRows(
  searchRows: SearchRow[],
  matchRows: MatchPanelRow[],
  toRow: (channel: StoredChannel) => SearchRow,
  kickoff?: { startMs: number; nowMs: number }
): SearchRow[] {
  if (matchRows.length === 0) return searchRows;
  const byKey = new Map(searchRows.map((row) => [row.channel.stream_id, row]));
  const used = new Set<string>();
  const top: SearchRow[] = [];
  for (const m of matchRows) {
    if (used.has(m.channel.stream_id)) continue;
    used.add(m.channel.stream_id);
    const base = byKey.get(m.channel.stream_id) ?? toRow(m.channel);
    const timed = kickoff && base.match === 'name' ? kickoffMatchKind(kickoff.startMs, kickoff.nowMs) : 'name';
    top.push({
      ...base,
      ...(timed !== 'name' ? { match: timed, matchStartMs: base.matchStartMs ?? kickoff!.startMs } : {}),
      matchGroup: m.group, matchReason: m.reason, matchRank: m.rank, language: m.language ?? base.language, region: m.region ?? base.region,
      matchedProgramTitle: base.matchedProgramTitle ?? m.programTitle,
    });
  }
  return [...top, ...searchRows.filter((row) => !used.has(row.channel.stream_id))];
}
