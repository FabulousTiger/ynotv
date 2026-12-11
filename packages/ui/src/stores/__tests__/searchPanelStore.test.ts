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
  it('defaults to enabled on the Info tab even with the old disabled preference', async () => {
    vi.mocked(readAppKvSync).mockImplementation((key) => key === 'search-panel' ? '{"enabled":false}' : null);
    const { useSearchPanelStore, searchPanelPersistence } = await import('../searchPanelStore');
    await searchPanelPersistence.whenReady;
    expect(useSearchPanelStore.getState()).toMatchObject({ enabled: true, tab: 'info' });
  });

  it('sanitizes garbage and preserves valid fields', async () => {
    const { emptyPanelFilters, sanitizeSearchPanel } = await import('../searchPanelStore');
    const defaults = {
      enabled: true, tab: 'info', group: 'none', order: 'quality', filters: emptyPanelFilters,
      compact: false, splitWeights: {}, manualOrders: {},
    };
    for (const value of [null, true, 'search', [], { enabled: 'true', tab: 'bogus' }]) {
      expect(sanitizeSearchPanel(value)).toEqual(defaults);
    }
    expect(sanitizeSearchPanel({ enabled: false, tab: 42 })).toEqual({ ...defaults, enabled: false });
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
      enabled: true, tab: 'info', group: 'event', order: 'manual',
      compact: false, splitWeights: {}, manualOrders: {},
      filters: { providers: ['a'], match: ['name'], status: [], categories: [''], highFps: true, hd: false },
    });
  });

  it('sets the tab without changing whether the panel is enabled', async () => {
    const { useSearchPanelStore, searchPanelPersistence } = await import('../searchPanelStore');
    await searchPanelPersistence.whenReady;
    useSearchPanelStore.getState().setTab('search');
    expect(useSearchPanelStore.getState()).toMatchObject({ enabled: true, tab: 'search' });
    useSearchPanelStore.getState().setTab('info');
    expect(useSearchPanelStore.getState().tab).toBe('info');
    await searchPanelPersistence.flush();
  });

  it('sanitizes compact mode, split weights and manual orders', async () => {
    const { sanitizeSearchPanel } = await import('../searchPanelStore');
    expect(sanitizeSearchPanel({
      compact: 'true',
      splitWeights: { a: 2, zero: 0, nan: NaN, inf: Infinity, neg: -1, str: '2', ' ': 1 },
      manualOrders: { keep: ['a', 'a', false, NaN, ' ', 'b'], bad: 2, empty: [], ' ': ['a'] },
    })).toMatchObject({ compact: false, splitWeights: { a: 2, zero: 0 }, manualOrders: { keep: ['a', 'b'] } });
  });

  it('keeps the 50 most recently saved manual orders and resets individual groups', async () => {
    const { useSearchPanelStore, sanitizeSearchPanel, searchPanelPersistence } = await import('../searchPanelStore');
    await searchPanelPersistence.whenReady;
    const { setManualOrder } = useSearchPanelStore.getState();
    for (let i = 0; i < 50; i++) setManualOrder(`query-${i}`, ['a']);
    setManualOrder('query-0', ['b']);
    setManualOrder('query-50', ['c']);
    const { manualOrders } = useSearchPanelStore.getState();
    expect(Object.keys(manualOrders)).toHaveLength(50);
    expect(manualOrders).toMatchObject({ 'query-0': ['b'], 'query-50': ['c'] });
    expect(manualOrders).not.toHaveProperty('query-1');
    expect(sanitizeSearchPanel({ manualOrders: { oldest: ['x'], ...manualOrders } }).manualOrders).toEqual(manualOrders);
    setManualOrder('query-0', []);
    expect(useSearchPanelStore.getState().manualOrders).not.toHaveProperty('query-0');
    await searchPanelPersistence.flush();
  });

  it('round trips all preferences through KV persistence', async () => {
    const { emptyPanelFilters, useSearchPanelStore, searchPanelPersistence } = await import('../searchPanelStore');
    await searchPanelPersistence.whenReady;
    useSearchPanelStore.getState().setEnabled(false);
    useSearchPanelStore.getState().setTab('search');
    useSearchPanelStore.getState().setGroup('category');
    useSearchPanelStore.getState().setOrder('source');
    useSearchPanelStore.getState().setCompact(true);
    useSearchPanelStore.getState().setSplitWeights({ a: 2, b: 0 });
    useSearchPanelStore.getState().setManualOrder('query', ['a', 'b']);
    const filters = { ...emptyPanelFilters, providers: ['a'], categories: ['Sports'], hd: true };
    useSearchPanelStore.getState().setFilters(filters);
    await searchPanelPersistence.flush();

    const savedPreferences = {
      enabled: false, tab: 'search', group: 'category', order: 'source',
      compact: true, splitWeights: { a: 2, b: 0 }, manualOrders: { query: ['a', 'b'] }, filters,
    };
    expect(writeAppKv).toHaveBeenCalledWith('search-panel-v2', JSON.stringify(savedPreferences));
    const [, saved] = vi.mocked(writeAppKv).mock.calls[0]!;
    vi.mocked(loadAppKv).mockResolvedValue(saved);
    vi.resetModules();

    const reloaded = await import('../searchPanelStore');
    await reloaded.searchPanelPersistence.whenReady;
    expect(reloaded.useSearchPanelStore.getState()).toMatchObject(savedPreferences);
    await reloaded.searchPanelPersistence.flush();
  });
});
