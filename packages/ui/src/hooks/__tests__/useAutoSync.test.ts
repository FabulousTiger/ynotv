import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ syncing: false, stale: false, calls: [] as string[] }));
vi.mock('react', () => ({ useEffect: (run: () => void) => { run(); }, useRef: (current: unknown) => ({ current }) }));
vi.mock('../../i18n', () => ({ default: { t: (key: string) => key } }));
vi.mock('../../db/sync', () => ({
  isEpgStale: async () => m.stale,
  isVodStale: async () => false, syncAllStaleGlobalEpgLinks: async () => {},
  syncSource: async () => { m.calls.push(`sync, syncing ${m.syncing}`); return { success: true }; },
  syncVodForSource: async () => ({}),
}));
vi.mock('../../services/bulk-ops', () => ({ bulkOps: { healthCheck: async () => true } }));
vi.mock('../../services/settings-cache', () => ({ getCachedSettings: async () => ({ data: { epgRefreshHours: 6 } }) }));
vi.mock('../../services/logoCache', () => ({ pruneLogoCache: async () => {} }));
vi.mock('../../stores/toastStore', () => ({ useToastStore: { getState: () => ({ addToast: () => {} }) } }));
vi.mock('../../utils/vodSyncFailures', () => ({ reportVodSyncFailures: () => {} }));
vi.mock('../useSportsPolling', () => ({ getSportsCacheEvents: () => ['cached'] }));
vi.mock('../../services/sports/kickoffChannelRefresh', () => ({
  refreshNamesBeforeKickoff: async (events: string[]) => { m.calls.push(`names ${events}, syncing ${m.syncing}`); },
}));
vi.mock('../../stores/uiStore', () => {
  const noop = () => () => {};
  return {
    useSetChannelSyncing: () => (on: boolean) => { m.syncing = on; },
    useSetVodSyncing: noop, useSetChannelSortOrder: noop, useSetCategorySortOrder: noop,
    useSetSyncStatusMessage: noop, useSetSyncProgress: noop,
  };
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  (window as any).storage = { getSources: async () => ({ data: [{ id: 'a', name: 'a', type: 'xtream', enabled: true }] }) };
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); delete (window as any).storage; });

it('refreshes the names in the 10-minute check, once the normal sync has ended', async () => {
  (await import('../useAutoSync')).useAutoSync();
  await vi.advanceTimersByTimeAsync(2100);
  expect(m.calls).toEqual([]);
  m.stale = true;
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(m.calls).toEqual(['sync, syncing true', 'names cached, syncing false']);
});
