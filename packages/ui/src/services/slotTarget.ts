import type { StoredChannel } from '../db';
import type { LayoutMode, MainSlot, ViewerSlot } from '../hooks/useMultiview';

export interface SlotIdentity {
  sourceId: string;
  streamId: string;
}

export type SendChannelToSlot = (slotId: number, channel: StoredChannel) => Promise<boolean>;

export function identityOf(channel: { source_id: string; stream_id: string }): SlotIdentity {
  return { sourceId: channel.source_id, streamId: channel.stream_id };
}

export function sameIdentity(a?: SlotIdentity | null, b?: SlotIdentity | null): boolean {
  return Boolean(a && b && a.sourceId === b.sourceId && a.streamId === b.streamId);
}

export function isValidIdentity(v: unknown): v is SlotIdentity {
  return typeof v === 'object' && v !== null
    && 'sourceId' in v && typeof v.sourceId === 'string' && v.sourceId.trim().length > 0
    && 'streamId' in v && typeof v.streamId === 'string' && v.streamId.trim().length > 0;
}

export function displaySourceName(sourceId: string, nameMap: Map<string, string> | Record<string, string>): string | null {
  const name = nameMap instanceof Map
    ? nameMap.get(sourceId)
    : Object.prototype.hasOwnProperty.call(nameMap, sourceId) ? nameMap[sourceId] : undefined;
  return name?.trim() && name !== sourceId ? name : null;
}

export function isSendableSlot(slotId: number, layout: LayoutMode): slotId is ViewerSlot['id'] {
  if (slotId === 2) return layout !== 'main';
  return (slotId === 3 || slotId === 4) && (layout === '2x2' || layout === 'bigbottom');
}

export function swapSlotContents(main: MainSlot, secondary: ViewerSlot) {
  const { channelName, channelUrl, sourceName, identity } = secondary;
  return {
    main: { channelName, channelUrl, sourceName, identity: identity ?? null },
    secondary: main.channelUrl
      ? { ...main, identity: main.identity ?? null, id: secondary.id, active: true }
      : { id: secondary.id, channelName: null, channelUrl: null, sourceName: null, identity: null, active: false },
  };
}

export function makeFallbackSlotChannel(channelName: string, channelUrl: string, identity?: SlotIdentity | null): StoredChannel {
  return {
    stream_id: identity?.streamId ?? `swap_${Date.now()}`,
    name: channelName || 'Unknown',
    stream_icon: '',
    epg_channel_id: '',
    category_ids: [],
    direct_url: channelUrl,
    source_id: identity?.sourceId ?? 'unknown',
  };
}
