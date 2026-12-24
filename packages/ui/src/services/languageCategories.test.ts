import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { channelInHiddenCategories, isOtherLanguageCategory, otherLanguageCategoryIds } from './languageCategories';

describe('isOtherLanguageCategory', () => {
  it.each([
    'UK| SPORT ᴴᴰ', 'US| ESPN+ PPV', 'CA| SPORTS EN', 'IE| IRELAND HD/4K', 'AU| STAN PPV', 'NZ| SKY SPORT',
    'NO| NORWAY ᴴᴰ/ᴿᴬᵂ', 'SE| SWEDEN ⱽᴵᴾ', 'DK| DENMARK ᴴᴰ', 'ASIA| ENGLISH', 'ASIA| UK', 'CR| CARIBBEAN AMP',
  ])('keeps English and Scandinavian %s', (name) => {
    expect(isOtherLanguageCategory(name)).toBe(false);
  });

  it.each([
    '4K| ᵁᴴᴰ ³⁸⁴⁰ᴾ', '8K| SPORT ON AIR', 'FOR ADULTS', 'AFR| DSTV VIP HD/4K', 'TS| TENNIS LIVE', 'WT| WORLD CRICKET',
    'HR| HORSE RACING HD/4K', 'CS| CHRISTMAS', 'PPV EVENTS', '',
  ])('keeps unknown language %s', (name) => {
    expect(isOtherLanguageCategory(name)).toBe(false);
  });

  it.each([
    'AR| BEIN SPORTS', 'DE| SKY SPORT', 'FR| CANAL+ LIVE', 'ES| DAZN PPV', 'CA| SPORTS FR', 'US| LATIN UNIVISION',
    'US| TELEMUNDO NETWORK', 'UK| UKRAINE HD/4K', 'FI| FINLAND ᴴᴰ', 'NL| SPORT HD/4K', 'PL| SPORTOWE', 'EXYU| 24/7',
    'ASIA| TAMIL', 'ASIA| HINDI', 'KU| KURDISH SPORT', 'AL| ALBANIA SPORT',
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
