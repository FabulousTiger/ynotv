import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadAppKv, readAppKvSync, writeAppKv } from '../../services/appKv';

vi.mock('../../services/appKv', () => ({
  readAppKvSync: vi.fn(() => null),
  loadAppKv: vi.fn(async () => null),
  writeAppKv: vi.fn(async () => {}),
  migrateFromLocalStorage: vi.fn(async () => {}),
}));
vi.mock('../../services/tauri-bridge', () => ({
  registerOnAppClose: vi.fn(),
}));

beforeEach(() => {
  vi.resetModules();
  vi.mocked(readAppKvSync).mockReturnValue(null);
  vi.mocked(loadAppKv).mockResolvedValue(null);
  vi.mocked(writeAppKv).mockClear();
});

describe('searchPanelStore', () => {
  it('defaults to disabled on the Info tab', async () => {
    const { useSearchPanelStore, searchPanelPersistence } = await import('../searchPanelStore');
    await searchPanelPersistence.whenReady;
    expect(useSearchPanelStore.getState()).toMatchObject({ enabled: false, tab: 'info' });
  });

  it('sanitizes garbage and preserves valid fields', async () => {
    const { emptyPanelFilters, sanitizeSearchPanel } = await import('../searchPanelStore');
    const defaults = { enabled: false, tab: 'info', group: 'none', order: 'quality', filters: emptyPanelFilters };
    for (const value of [null, true, 'search', [], { enabled: 'true', tab: 'bogus' }]) {
      expect(sanitizeSearchPanel(value)).toEqual(defaults);
    }
    expect(sanitizeSearchPanel({ enabled: true, tab: 42 })).toEqual({ ...defaults, enabled: true });
    expect(sanitizeSearchPanel({ enabled: 1, tab: 'search', extra: 1 })).toEqual({ ...defaults, tab: 'search' });
  });

  it('validates group, order and filter values from persisted data', async () => {
    const { sanitizeSearchPanel } = await import('../searchPanelStore');
    expect(sanitizeSearchPanel({
      group: 'event', order: 'manual',
      filters: {
        providers: ['a', 'a', ' ', 3], match: ['name', 'old', 'name'], status: 'alive',
        categories: ['', 'Sports', 'Sports', null], highFps: true, hd: 'true',
      },
    })).toEqual({
      enabled: false, tab: 'info', group: 'event', order: 'quality',
      filters: { providers: ['a'], match: ['name'], status: [], categories: [''], highFps: true, hd: false },
    });
  });

  it('sets the tab without changing whether the panel is enabled', async () => {
    const { useSearchPanelStore, searchPanelPersistence } = await import('../searchPanelStore');
    await searchPanelPersistence.whenReady;
    useSearchPanelStore.getState().setTab('search');
    expect(useSearchPanelStore.getState()).toMatchObject({ enabled: false, tab: 'search' });
    useSearchPanelStore.getState().setTab('info');
    expect(useSearchPanelStore.getState().tab).toBe('info');
    await searchPanelPersistence.flush();
  });

  it('round trips all preferences through KV persistence', async () => {
    const { emptyPanelFilters, useSearchPanelStore, searchPanelPersistence } = await import('../searchPanelStore');
    await searchPanelPersistence.whenReady;
    useSearchPanelStore.getState().setEnabled(true);
    useSearchPanelStore.getState().setTab('search');
    useSearchPanelStore.getState().setGroup('category');
    useSearchPanelStore.getState().setOrder('source');
    const filters = { ...emptyPanelFilters, providers: ['a'], categories: ['Sports'], hd: true };
    useSearchPanelStore.getState().setFilters(filters);
    await searchPanelPersistence.flush();

    const savedPreferences = { enabled: true, tab: 'search', group: 'category', order: 'source', filters };
    expect(writeAppKv).toHaveBeenCalledWith('search-panel', JSON.stringify(savedPreferences));
    const [, saved] = vi.mocked(writeAppKv).mock.calls[0]!;
    vi.mocked(loadAppKv).mockResolvedValue(saved);
    vi.resetModules();

    const reloaded = await import('../searchPanelStore');
    await reloaded.searchPanelPersistence.whenReady;
    expect(reloaded.useSearchPanelStore.getState()).toMatchObject(savedPreferences);
    await reloaded.searchPanelPersistence.flush();
  });
});
