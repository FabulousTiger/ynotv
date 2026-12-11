import { describe, expect, it } from 'vitest';
import { fallbackView, visibleViews } from './providerOnly';

describe('provider-only navigation', () => {
  const views = ['none', 'guide', 'stremio', 'nuvio', 'movies', 'jellyfin'] as const;

  it('filters only the named integrations and restores their original order when disabled', () => {
    expect(visibleViews(views, true)).toEqual(['none', 'guide', 'movies', 'jellyfin']);
    expect(visibleViews(views, false)).toEqual(views);
  });

  it('filters Strem and Nuvio settings descriptors', () => {
    const sources = { id: 'sources', label: 'Sources' };
    const tabs = [sources, { id: 'strem', label: 'STREM' }, { id: 'nuvio', label: 'Nuvio' }];
    expect(visibleViews(tabs, true)).toEqual([sources]);
    expect(visibleViews(tabs, false)).toEqual(tabs);
  });

  it('uses the Guide for a hidden view and preserves other views', () => {
    expect(fallbackView('stremio', true)).toBe('guide');
    expect(fallbackView('nuvio', true)).toBe('guide');
    expect(fallbackView('nuvio', false)).toBe('nuvio');
    expect(fallbackView('none', true)).toBe('none');
    expect(fallbackView('movies', true)).toBe('movies');
  });
});
