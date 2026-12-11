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
    const { sanitizeSearchPanel } = await import('../searchPanelStore');
    for (const value of [null, true, 'search', [], { enabled: 'true', tab: 'bogus' }]) {
      expect(sanitizeSearchPanel(value)).toEqual({ enabled: false, tab: 'info' });
    }
    expect(sanitizeSearchPanel({ enabled: true, tab: 42 })).toEqual({ enabled: true, tab: 'info' });
    expect(sanitizeSearchPanel({ enabled: 1, tab: 'search', extra: 1 })).toEqual({ enabled: false, tab: 'search' });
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

  it('round trips both preferences through KV persistence', async () => {
    const { useSearchPanelStore, searchPanelPersistence } = await import('../searchPanelStore');
    await searchPanelPersistence.whenReady;
    useSearchPanelStore.getState().setEnabled(true);
    useSearchPanelStore.getState().setTab('search');
    await searchPanelPersistence.flush();

    expect(writeAppKv).toHaveBeenCalledWith('search-panel', '{"enabled":true,"tab":"search"}');
    const [, saved] = vi.mocked(writeAppKv).mock.calls[0]!;
    vi.mocked(loadAppKv).mockResolvedValue(saved);
    vi.resetModules();

    const reloaded = await import('../searchPanelStore');
    await reloaded.searchPanelPersistence.whenReady;
    expect(reloaded.useSearchPanelStore.getState()).toMatchObject({ enabled: true, tab: 'search' });
    await reloaded.searchPanelPersistence.flush();
  });
});
