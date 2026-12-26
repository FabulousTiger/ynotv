// Runs the auto-sync effect of App.tsx itself, cut from its source: App is too large to render here,
// and a copy or a mock of the timer would keep passing when App stops calling the refresh.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const app = readFileSync(fileURLToPath(new URL('../../../App.tsx', import.meta.url)), 'utf8');
const TEN_MINUTES = 10 * 60_000;

let calls: string[];
let stale: boolean;
let sources: any[];
let stop: () => void;

function startEffect() {
  const from = app.indexOf('const isAutoSyncingRef = useRef(false);');
  const end = '}, [setChannelSortOrder, setChannelSyncing, setVodSyncing, setSyncStatusMessage, setSyncProgress]);';
  const to = app.indexOf(end, from);
  expect(from > -1 && to > from, 'auto-sync effect not found in App.tsx').toBe(true);
  const code = ts.transpileModule(app.slice(from, to + end.length), {
    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
  }).outputText;
  let syncing = false;
  const scope: Record<string, unknown> = {
    AUTO_SYNC_CHECK_INTERVAL_MS: TEN_MINUTES, hasStartupAutoSyncTriggered: false, channelSortOrderMigrated: true,
    useRef: (current: unknown) => ({ current }),
    useEffect: (run: () => () => void) => { stop = run(); },
    i18n: { t: (key: string) => key },
    useToastStore: { getState: () => ({ addToast: () => {} }) },
    bulkOps: { healthCheck: async () => true },
    isEpgStale: async () => stale, isVodStale: async () => false,
    setChannelSyncing: (on: boolean) => { syncing = on; },
    syncSource: async () => { calls.push(`sync, syncing ${syncing}`); return { success: true }; },
    getSportsCacheEvents: () => ['cached'],
    refreshNamesBeforeKickoff: async (events: string[]) => { calls.push(`names ${events}, syncing ${syncing}`); },
  };
  // Every other name App.tsx uses there is a setter without effect on this test
  const names = new Proxy(scope, {
    has: (_, key) => typeof key === 'string' && !(key in globalThis),
    get: (target, key) => (typeof key !== 'string' ? undefined : key in target ? target[key] : () => undefined),
  });
  new Function('names', `with (names) { ${code} }`)(names);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  [calls, stale, sources] = [[], false, [{ id: 'a', name: 'a', type: 'xtream', enabled: true }]];
  (window as any).storage = { getSources: async () => ({ data: sources }), getSettings: async () => ({ data: {} }) };
});
afterEach(() => { stop(); vi.useRealTimers(); vi.restoreAllMocks(); delete (window as any).storage; });

it('refreshes the names in the periodic check only, once its normal sync has ended', async () => {
  startEffect();
  await vi.advanceTimersByTimeAsync(TEN_MINUTES - 1);
  expect(calls).toEqual([]);
  stale = true;
  await vi.advanceTimersByTimeAsync(1);
  expect(calls).toEqual(['sync, syncing true', 'names cached, syncing false']);
});

it('also gets there when the normal check stops early', async () => {
  sources = [];
  startEffect();
  await vi.advanceTimersByTimeAsync(TEN_MINUTES);
  expect(calls).toEqual(['names cached, syncing false']);
});

it('stops with the app', async () => {
  startEffect();
  stop();
  await vi.advanceTimersByTimeAsync(TEN_MINUTES);
  expect(calls).toEqual([]);
});
