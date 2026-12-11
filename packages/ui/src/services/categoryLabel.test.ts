import { describe, expect, it } from 'vitest';
import { categoryLabelFor } from './categoryLabel';

describe('categoryLabelFor', () => {
  it('uses the first ID from a JSON array and keeps linked category keys intact', () => {
    const names = new Map([['link:42', 'Linked Sports'], ['provider_3', 'News']]);
    expect(categoryLabelFor({ category_ids: '["link:42","provider_3"]' }, names)).toBe('Linked Sports');
  });

  it('looks up plain IDs under the provider when a scoped entry exists', () => {
    const names = new Map([['42', 'Unscoped'], ['provider_42', 'News']]);
    expect(categoryLabelFor({ source_id: 'provider', category_ids: [42] }, names)).toBe('News');
  });

  it('falls back from a provider-prefixed ID to a plain key', () => {
    const names = new Map([['42', 'News']]);
    expect(categoryLabelFor({ source_id: 'provider', category_ids: ['provider_42'] }, names)).toBe('News');
    expect(categoryLabelFor({ category_ids: '[42]' }, names)).toBe('News');
  });

  it('uses the display tail when the first category has no entry', () => {
    const names = new Map([['known', 'Known']]);
    expect(categoryLabelFor({
      category_ids: ['missing', 'known'],
      source_category_display: 'Provider → Playlist →  Sports  ',
    }, names)).toBe('Sports');
    expect(categoryLabelFor({ source_category_display: 'Sports' }, null)).toBe('Sports');
  });

  it('returns null for absent or unusable data', () => {
    expect(categoryLabelFor({}, null)).toBeNull();
    expect(categoryLabelFor({ category_ids: { invalid: true } }, new Map())).toBeNull();
    expect(categoryLabelFor({ category_ids: 'invalid', source_category_display: 'Provider → ' }, null)).toBeNull();
  });
});
