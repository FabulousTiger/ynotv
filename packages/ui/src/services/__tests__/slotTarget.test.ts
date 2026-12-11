import { describe, expect, it } from 'vitest';
import type { LayoutMode } from '../../hooks/useMultiview';
import {
  displaySourceName, identityOf, isSendableSlot, isValidIdentity, makeFallbackSlotChannel, sameIdentity, swapSlotContents,
} from '../slotTarget';

const first = { sourceId: 'provider-a', streamId: 'stream-a' };
const second = { sourceId: 'provider-b', streamId: 'stream-b' };

describe('slot identity', () => {
  it('uses both channel identifiers to compare identities', () => {
    expect(identityOf({ source_id: 'provider-a', stream_id: 'stream-a' })).toEqual(first);
    expect(sameIdentity(first, { ...first })).toBe(true);
    expect(sameIdentity(first, { ...first, sourceId: second.sourceId })).toBe(false);
    expect(sameIdentity(first, { ...first, streamId: second.streamId })).toBe(false);
    expect(sameIdentity(first)).toBe(false);
    expect(sameIdentity(null, null)).toBe(false);
  });

  it('accepts only identities with two non-empty strings', () => {
    expect(isValidIdentity(first)).toBe(true);
    for (const value of [undefined, null, {}, 'provider-a', { sourceId: 'provider-a' },
      { ...first, sourceId: '' }, { ...first, streamId: '  ' }, { ...first, streamId: 1 }]) {
      expect(isValidIdentity(value)).toBe(false);
    }
  });

  it('only displays a real source name from either map shape', () => {
    expect(displaySourceName(first.sourceId, new Map([[first.sourceId, 'Sports TV']]))).toBe('Sports TV');
    expect(displaySourceName(first.sourceId, { [first.sourceId]: 'Sports TV' })).toBe('Sports TV');
    expect(displaySourceName(first.sourceId, new Map([[first.sourceId, first.sourceId]]))).toBeNull();
    expect(displaySourceName(first.sourceId, { [first.sourceId]: first.sourceId })).toBeNull();
    expect(displaySourceName(first.sourceId, {})).toBeNull();
    expect(displaySourceName('constructor', {})).toBeNull();
  });

  it('uses a source ID for fallback playback even when the channel name resembles a provider name', () => {
    const url = 'https://example.test/live';
    expect(makeFallbackSlotChannel('Sports TV', url)).toMatchObject({ name: 'Sports TV', source_id: 'unknown' });
    expect(makeFallbackSlotChannel('Sports TV', url, first)).toMatchObject({
      name: 'Sports TV', source_id: first.sourceId, stream_id: first.streamId,
    });
  });

  it('exchanges playback fields in both directions', () => {
    const main = { channelName: 'Main', channelUrl: 'main', sourceName: 'One', identity: first };
    const secondary = { channelName: 'Second', channelUrl: 'second', sourceName: 'Two', identity: second };
    expect(swapSlotContents(main, { ...secondary, id: 3, active: true })).toEqual({
      main: secondary,
      secondary: { ...main, id: 3, active: true },
    });
  });
});

const layouts: [LayoutMode, number[]][] = [
  ['main', []],
  ['pip', [2]],
  ['2x2', [2, 3, 4]],
  ['bigbottom', [2, 3, 4]],
  ['sbs', [2]],
];

it.each(layouts)('only sends to the visible secondary slots in %s', (layout, slots) => {
  expect([0, 1, 2, 3, 4, 5, 2.5].filter(id => isSendableSlot(id, layout))).toEqual(slots);
});
