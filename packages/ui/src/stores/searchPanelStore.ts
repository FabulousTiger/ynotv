import { create } from 'zustand';
import type { GroupMode, MatchKind, OrderMode, RowStatus } from '../services/searchModel';
import { HIGH_FPS_MIN } from '../services/probeRank';
import { bindStoreToKv } from './persistToKv';

export type SearchPanelTab = 'info' | 'search';
export type SearchPanelOrder = OrderMode;

export const panelGroups = ['none', 'provider', 'category', 'event'] as const satisfies readonly GroupMode[];
export const panelOrders = ['quality', 'manual', 'name', 'source'] as const satisfies readonly SearchPanelOrder[];
export const panelMatches = ['live', 'upcoming', 'name'] as const satisfies readonly MatchKind[];
export const panelStatuses = ['alive', 'dead', 'waiting'] as const satisfies readonly RowStatus[];

export interface SearchPanelFilters {
  providers: string[];
  match: MatchKind[];
  status: RowStatus[];
  categories: string[];
  highFps: boolean;
  hd: boolean;
}

export const emptyPanelFilters: SearchPanelFilters = {
  providers: [], match: [], status: [], categories: [], highFps: false, hd: false,
};

interface SearchPanelPreferences {
  enabled: boolean;
  tab: SearchPanelTab;
  group: GroupMode;
  order: SearchPanelOrder;
  filters: SearchPanelFilters;
  compact: boolean;
  splitWeights: Record<string, number>;
  manualOrders: Record<string, string[]>;
}

interface SearchPanelState extends SearchPanelPreferences {
  setEnabled: (enabled: boolean) => void;
  setTab: (tab: SearchPanelTab) => void;
  setGroup: (group: GroupMode) => void;
  setOrder: (order: SearchPanelOrder) => void;
  setFilters: (filters: SearchPanelFilters) => void;
  setCompact: (compact: boolean) => void;
  setSplitWeights: (splitWeights: Record<string, number>) => void;
  setManualOrder: (key: string, ids: string[]) => void;
}

const defaults: SearchPanelPreferences = {
  enabled: true, tab: 'info', group: 'none', order: 'quality', filters: emptyPanelFilters,
  compact: false, splitWeights: {}, manualOrders: {},
};

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string'))] : [];
}

function sanitizeSplitWeights(value: unknown): Record<string, number> {
  return Object.fromEntries(Object.entries(record(value)).filter((entry): entry is [string, number] =>
    entry[0].trim() !== '' && typeof entry[1] === 'number' &&
    Number.isFinite(entry[1]) && entry[1] >= 0 && entry[1] <= 1_000_000
  ));
}

function sanitizeManualOrders(value: unknown): Record<string, string[]> {
  return Object.fromEntries(Object.entries(record(value))
    .map(([key, ids]): [string, string[]] => [key, strings(ids).filter((id) => id.trim())])
    .filter(([key, ids]) => key.trim() && ids.length > 0)
    .slice(-50));
}

export function toSearchFilters(filters: SearchPanelFilters) {
  return {
    providers: new Set(filters.providers),
    match: new Set(filters.match),
    status: new Set(filters.status),
    categories: new Set(filters.categories),
    minFps: filters.highFps ? HIGH_FPS_MIN : undefined,
    minHeight: filters.hd ? 1080 : undefined,
  };
}

export function sanitizeSearchPanel(value: unknown): SearchPanelPreferences {
  const { enabled, tab, group, order, filters, compact, splitWeights, manualOrders } = record(value);
  const rawFilters = record(filters);
  const match = strings(rawFilters.match);
  const status = strings(rawFilters.status);
  return {
    enabled: typeof enabled === 'boolean' ? enabled : defaults.enabled,
    tab: tab === 'search' ? 'search' : defaults.tab,
    group: panelGroups.find((mode) => mode === group) ?? defaults.group,
    order: panelOrders.find((mode) => mode === order) ?? defaults.order,
    compact: compact === true,
    splitWeights: sanitizeSplitWeights(splitWeights),
    manualOrders: sanitizeManualOrders(manualOrders),
    filters: {
      providers: strings(rawFilters.providers).filter((id) => id.trim() !== ''),
      match: panelMatches.filter((kind) => match.includes(kind)),
      status: panelStatuses.filter((kind) => status.includes(kind)),
      categories: strings(rawFilters.categories).slice(0, 1),
      highFps: rawFilters.highFps === true,
      hd: rawFilters.hd === true,
    },
  };
}

export const useSearchPanelStore = create<SearchPanelState>()((set) => ({
  ...defaults,
  setEnabled: (enabled) => set({ enabled }),
  setTab: (tab) => set({ tab }),
  setGroup: (group) => set({ group }),
  setOrder: (order) => set({ order }),
  setFilters: (filters) => set({ filters }),
  setCompact: (compact) => set({ compact }),
  setSplitWeights: (splitWeights) => set({ splitWeights: sanitizeSplitWeights(splitWeights) }),
  setManualOrder: (key, ids) => set(({ manualOrders }) => ({
    manualOrders: sanitizeManualOrders(Object.fromEntries([
      ...Object.entries(manualOrders).filter(([savedKey]) => savedKey !== key),
      [key, ids],
    ])),
  })),
}));

export const searchPanelPersistence = bindStoreToKv<SearchPanelPreferences>(
  // Start everyone with the panel on after beta.8, which defaulted to off.
  'search-panel-v2',
  JSON.parse,
  (value) => {
    if (value) useSearchPanelStore.setState(value);
  },
  (value) => JSON.stringify(value),
  () => {
    const { enabled, tab, group, order, compact, splitWeights, manualOrders, filters } = useSearchPanelStore.getState();
    return { enabled, tab, group, order, compact, splitWeights, manualOrders, filters };
  },
  (fn) => useSearchPanelStore.subscribe(fn),
  sanitizeSearchPanel
);
