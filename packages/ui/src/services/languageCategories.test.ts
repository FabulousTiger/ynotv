import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { channelInHiddenCategories, isOtherLanguageCategory, otherLanguageCategoryIds } from './languageCategories';

describe('isOtherLanguageCategory', () => {
  it.each([
    'UK| Arena ᴴᴰ', 'US| Arena Plus PPV', 'CA| Arena EN', 'IE| Vista IRELAND HD/4K', 'AU| Arena Pacific PPV', 'NZ| Arena Sky Sport',
    'NO| NORWAY Extra ᴴᴰ/ᴿᴬᵂ', 'SE| SWEDEN Extra ⱽᴵᴾ', 'DK| DENMARK Extra ᴴᴰ', 'ASIA| Vista ENGLISH', 'ASIA| Vista UK', 'CR| CARIBBEAN WAVE',
  ])('keeps English and Scandinavian %s', (name) => {
    expect(isOtherLanguageCategory(name)).toBe(false);
  });

  it.each([
    '4K| VISTA ᵁᴴᴰ ³⁸⁴⁰ᴾ', '8K| ARENA LIVE', 'ADULT PICKS', 'AFR| ARENA VIP HD/4K', 'TS| COURT LIVE', 'WT| GLOBAL CRICKET',
    'HR| Horse Racing Finals HD/4K', 'CS| WINTER SPECIALS', 'PPV EVENTS', '',
  ])('keeps unknown language %s', (name) => {
    expect(isOtherLanguageCategory(name)).toBe(false);
  });

  it.each([
    'AR| Arena World SPORTS', 'DE| Arena Sky Sport', 'FR| Arena Plus LIVE', 'ES| Arena Live PPV', 'CA| Arena FR', 'US| Vista LATIN UNIVISION',
    'US| Vista TELEMUNDO NETWORK', 'UK| Vista UKRAINE HD/4K', 'FI| Vista FINLAND ᴴᴰ', 'NL| Arena HD/4K', 'PL| Liga Sportowa', 'EXYU| Vista 24/7',
    'ASIA| Cinema TAMIL', 'ASIA| Vista HINDI', 'KU| Vista KURDISH SPORT', 'AL| Vista ALBANIA SPORT',
  ])('hides other language %s', (name) => {
    expect(isOtherLanguageCategory(name)).toBe(true);
  });
});

describe('channelInHiddenCategories', () => {
  const hidden = otherLanguageCategoryIds([
    { category_id: '1', category_name: 'DE| SPORT' },
    { category_id: '2', category_name: 'UK| SPORT' },
    { category_id: '3', category_name: 'AR| SPORT' },
  ]);

  it('hides a channel only when all its categories are hidden', () => {
    expect([...hidden].sort()).toEqual(['1', '3']);
    expect(channelInHiddenCategories('["1","3"]', hidden)).toBe(true);
    expect(channelInHiddenCategories(['1', '2'], hidden)).toBe(false);
    expect(channelInHiddenCategories('[]', hidden)).toBe(false);
    expect(channelInHiddenCategories(undefined, hidden)).toBe(false);
    expect(channelInHiddenCategories(['1'], new Set())).toBe(false);
  });

  it('never hides a channel that has a visible category', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom('1', '2', '3', '9')), (ids) => {
        const expected = ids.length > 0 && ids.every((id) => hidden.has(id));
        expect(channelInHiddenCategories(ids, hidden)).toBe(expected);
        // The stored JSON form, twice: the cached verdict matches the parsed one.
        expect(channelInHiddenCategories(JSON.stringify(ids), hidden)).toBe(expected);
        expect(channelInHiddenCategories(JSON.stringify(ids), hidden)).toBe(expected);
      })
    );
  });
});
