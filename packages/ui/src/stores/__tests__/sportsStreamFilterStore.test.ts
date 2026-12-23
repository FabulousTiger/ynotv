import { describe, it, expect, beforeEach } from 'vitest';
import { useSportsStreamFilterStore } from '../sportsStreamFilterStore';

describe('sportsStreamFilterStore', () => {
  beforeEach(() => useSportsStreamFilterStore.getState().clearLanguageGroups());

  it('toggles groups in a fixed order and saves them', () => {
    const s = useSportsStreamFilterStore.getState();
    s.toggleLanguageGroup('en');
    s.toggleLanguageGroup('no');
    expect(useSportsStreamFilterStore.getState().languageGroups).toEqual(['no', 'en']);
    expect(JSON.parse(localStorage.getItem('sports-stream-language-filter')!).state.languageGroups).toEqual(['no', 'en']);
    s.toggleLanguageGroup('no');
    expect(useSportsStreamFilterStore.getState().languageGroups).toEqual(['en']);
  });

  it('drops unknown saved values on load', async () => {
    localStorage.setItem('sports-stream-language-filter', JSON.stringify({ state: { languageGroups: ['scandinavian', 'xx', 5] }, version: 1 }));
    await useSportsStreamFilterStore.persist.rehydrate();
    expect(useSportsStreamFilterStore.getState().languageGroups).toEqual(['scandinavian']);
  });
});
