import { describe, it, expect, vi } from 'vitest';

const categories: Record<string, { category_id: string; category_name: string }> = {
  ar: { category_id: 'ar', category_name: 'AR | Arabic Sports' },
  uk: { category_id: 'uk', category_name: 'UK | Sports' },
  uk247: { category_id: 'uk247', category_name: 'UK| 24/7 MOVIES' },
};
vi.mock('../../db', () => ({
  db: { categories: { get: async (id: string) => categories[id] } },
  getLastCategory: vi.fn(),
  setLastCategory: vi.fn(),
  getFavoriteSourceOrder: vi.fn(),
}));

import { visibleCategoryId } from '../useChannels';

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
