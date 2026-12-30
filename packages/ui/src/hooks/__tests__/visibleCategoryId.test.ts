import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';

const categories: Record<string, { category_id: string; category_name: string }> = {
  ar: { category_id: 'ar', category_name: 'AR | Arabic Sports' },
  uk: { category_id: 'uk', category_name: 'UK | Sports' },
  uk247: { category_id: 'uk247', category_name: 'UK| 24/7 MOVIES' },
};
const { channel, links, memberships } = vi.hoisted(() => ({
  channel: { stream_id: 'channel', source_id: 'source', name: 'Sports', category_ids: ['ar'], direct_url: '' },
  links: vi.fn(),
  memberships: vi.fn(),
}));
vi.mock('../../db', () => ({
  db: {
    categories: {
      get: async (id: string) => categories[id],
      toArray: async () => Object.values(categories).map((category) => ({ ...category, source_id: 'source' })),
    },
    channels: { get: async () => channel, count: async () => 12_000 },
    query: async (sql: string) => sql.includes('FROM channel_categories') ? memberships() : [],
    playlistCategoryLinks: { toArray: links },
    customPlaylists: { toArray: async () => [{ playlist_id: 'playlist' }] },
    playlistIndividualChannels: { where: () => ({ equals: () => ({ toArray: async () => [] }) }) },
  },
  getLastCategory: vi.fn(),
  setLastCategory: vi.fn(),
  getFavoriteSourceOrder: vi.fn(),
}));

import { resolveSearchGuideCategory, visibleCategoryId } from '../useChannels';
import { useSettingsStore } from '../../stores/settingsStore';
import { useUIStore } from '../../stores/uiStore';

describe('visibleCategoryId', () => {
  it('falls back to All Channels when the language filter hides the selected category', async () => {
    expect(await visibleCategoryId('ar', true)).toBeNull();
  });

  it('keeps a visible category, an unknown id, and any category while the filter is off', async () => {
    expect(await visibleCategoryId('uk', true)).toBe('uk');
    expect(await visibleCategoryId('__allsrc_1', true)).toBe('__allsrc_1');
    expect(await visibleCategoryId('ar', false)).toBe('ar');
    expect(await visibleCategoryId(null, true)).toBeNull();
  });

  it('keeps the 24/7 tab and English 24/7 categories with the language filter on', async () => {
    expect(await visibleCategoryId('__247__', true)).toBe('__247__');
    expect(await visibleCategoryId('__247__', false, true)).toBe('__247__');
    expect(await visibleCategoryId('uk247', true, true)).toBe('uk247');
  });

  it('leaves the 24/7 tab for All Channels once its setting is off', async () => {
    expect(await visibleCategoryId('__247__', true, false)).toBeNull();
    expect(await visibleCategoryId('__247__', false, false)).toBeNull();
  });
});

describe('resolveSearchGuideCategory', () => {
  const settings = useSettingsStore.getInitialState();
  const { includeAllChannelsToPlaylist } = useUIStore.getInitialState();
  beforeEach(() => {
    vi.stubGlobal('window', { storage: { getSources: async () => ({ data: [{ id: 'source' }] }) } });
    useSettingsStore.setState({ liveTvEnglishScandinavianOnly: true, liveTvHide247: false, showAllChannels: true });
    useUIStore.setState({ includeAllChannelsToPlaylist: true });
    memberships.mockReturnValue([{ category_id: 'ar' }]);
    links.mockReturnValue([]);
  });
  afterEach(() => {
    useSettingsStore.setState(settings);
    useUIStore.setState({ includeAllChannelsToPlaylist });
    vi.unstubAllGlobals();
  });

  it('finds a playlist link for a language-hidden channel even when All Channels filters it out', async () => {
    links.mockReturnValue([{ id: 42, playlist_id: 'playlist', source_id: 'source', category_id: 'ar' }]);
    expect(await resolveSearchGuideCategory(channel, '__allsrc_source')).toBe('__plcat_42');
    expect(await resolveSearchGuideCategory(channel, '__allsrc_pl_playlist')).toBe('__allsrc_pl_playlist');
  });

  it('leaves the guide alone when a hidden channel has no visible membership', async () => {
    expect(await resolveSearchGuideCategory(channel, 'uk')).toBeUndefined();
  });

  it('uses actual map membership and only offers the source list when enabled', async () => {
    memberships.mockReturnValue([{ category_id: 'uk' }]);
    expect(await resolveSearchGuideCategory(channel, 'ar')).toBe('uk');
    memberships.mockReturnValue([]);
    useSettingsStore.setState({ liveTvEnglishScandinavianOnly: false });
    expect(await resolveSearchGuideCategory(channel, 'uk')).toBe('__allsrc_source');
    useUIStore.setState({ includeAllChannelsToPlaylist: false });
    expect(await resolveSearchGuideCategory(channel, 'uk')).toBeUndefined();
  });
});
