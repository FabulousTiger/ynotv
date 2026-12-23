// Suggested streams as the phone remote receives them: name, reason, language tag and group.
import type { RankedChannel } from './streamRanking';
import { LANGUAGE_GROUPS, filterByLanguage, languageGroup, languageTag } from './channelLabels';

export interface RemoteStream {
  stream_id: string;
  channel_name: string;
  logo?: string;
  reason?: string;
  lang_tag?: string;
  lang_group?: string;
  /** Only shown with a language filter on (beyond the usual list). */
  reserve?: boolean;
  /** With a filter on, the phone sorts by score, then by this place in the app's filtered order. */
  score?: number;
  order?: number;
}

export function toRemoteStreams(channels: RankedChannel[]): RemoteStream[] {
  const order = new Map<RankedChannel, number>();
  for (const g of LANGUAGE_GROUPS) filterByLanguage(channels, [g]).forEach((c, i) => order.set(c, i));
  return channels.map((c) => ({
    stream_id: c.stream_id,
    channel_name: c.alias || c.name,
    logo: c.stream_icon,
    reason: c.matchReason,
    lang_tag: languageTag(c.language, c.region),
    lang_group: languageGroup(c.language),
    reserve: c.languageReserve || undefined,
    score: c.matchScore,
    order: order.get(c),
  }));
}
