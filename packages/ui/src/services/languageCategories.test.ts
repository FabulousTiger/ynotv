import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { channelInHiddenCategories, isOtherLanguageCategory, otherLanguageCategoryIds } from './languageCategories';

describe('isOtherLanguageCategory', () => {
  it.each([
    'DE | Arena', 'AR: Arena', 'FR - Arena', '[FR] Arena', '(IT) Cinema', '|PT| Stage',
    'jp / Courts', 'BR • Arena', 'PL–Arena', 'TR_Arena', 'ES', 'Germany', 'Deutschland',
    'France', 'Arabic', 'French', 'Italia', 'Polska', 'Turkey', 'Türkiye', 'Deutsch',
    'Français', 'Español', 'Português', 'Polski', 'Italiano', 'Türkçe', 'Hrvatska',
    'Nederland', 'Suomi', 'Greece', 'Brazil', 'Brasil', 'Czechia', 'Česko', 'Hindi cinema',
    'رياضة ٢', 'Спорт HD', 'Αθλητικά', 'חדשות', 'समाचार', 'செய்திகள்', 'খেলা', 'กีฬา',
    '体育', 'テレビ', '스포츠', '🎥 映画 4K', 'FR | Direct', 'DE | No limits',
    'CA | Canada FR', 'CA: Québec', 'French Canadian', 'DE | Arena NO LIMITS', 'GER: Courts',
    'DE | French', 'FI - Finnish', 'Brasil • Notícias', 'Україна', 'SA | Courts', 'TR: Stage',
  ])('hides a clear language outside the selection in %s', (name) => {
    expect(isOtherLanguageCategory(name)).toBe(true);
  });

  it.each([
    'UK: Courts', 'US - Arena', 'CA | Local', '[AU] Arena', 'NZ: Local', 'IE - News',
    'ZA: Stage', 'Jamaica', 'South Africa', 'Canada', 'Australia', 'New Zealand', 'Ireland',
    'NO: Arena', 'SE - Stage', '[DK] Arena', 'Norge', 'Sverige', 'Danmark', 'Norsk', 'Svenska', 'Dansk',
    'FR / EN | Stage', 'DE + NO | Courts', 'FR | Arena EN', 'DE | English', 'Arabic / Swedish',
    'France & Denmark', 'Polski + Norsk', 'English / العربية', '日本語 + Dansk', 'FI | Svenska',
    'HR| Horse Racing Club', "IT\'S SHOWTIME", 'NO LIMITS', 'Tour de Coast', 'Club de Nuit',
    'Sports DE Extra', 'IN THE ZONE', 'IT Crowd', 'TV | Kids', 'HD: Replay', 'SD | Classics',
    'FM: Radio', '4K | Showcase', 'ZZ - Unknown', 'Stage [HD]', 'Arena 24', '🎬 123', 'World',
    'Frenchman Creek', 'Polishers', 'Studio 東京', 'Music & News', 'Live', 'Kids', 'Asia',
    'EN: French', 'EN | Deutsch', 'FR | EN | Cinema', 'FR | NO', '[SE] [FR] Films',
    'FR-SE: Courts', 'Arabic / EN / Sport', 'DE | DK: Courts', 'FR | Sport (EN)',
    'EN + বাংলা', 'French / Norwegian', 'EU | Arena', '4K: Stars', 'JAzz', 'World Tour de France EN',
  ])('keeps selected languages, mixed feeds and ambiguous topics in %s', (name) => {
    expect(isOtherLanguageCategory(name)).toBe(false);
  });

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
