import { create } from 'zustand';
import type { GroupMode, MatchKind, OrderMode, RowStatus } from '../services/searchModel';
import { HIGH_FPS_MIN } from '../services/probeRank';
import { bindStoreToKv } from './persistToKv';

export type SearchPanelTab = 'info' | 'search';
export type SearchPanelOrder = Exclude<OrderMode, 'manual'>;

export const panelGroups = ['none', 'provider', 'category', 'event'] as const satisfies readonly GroupMode[];
export const panelOrders = ['quality', 'name', 'source'] as const satisfies readonly SearchPanelOrder[];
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
}

interface SearchPanelState extends SearchPanelPreferences {
  setEnabled: (enabled: boolean) => void;
  setTab: (tab: SearchPanelTab) => void;
  setGroup: (group: GroupMode) => void;
  setOrder: (order: SearchPanelOrder) => void;
  setFilters: (filters: SearchPanelFilters) => void;
}

const defaults: SearchPanelPreferences = {
  enabled: false, tab: 'info', group: 'none', order: 'quality', filters: emptyPanelFilters,
};

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string'))] : [];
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
  const { enabled, tab, group, order, filters } = record(value);
  const rawFilters = record(filters);
  const match = strings(rawFilters.match);
  const status = strings(rawFilters.status);
  return {
    enabled: enabled === true,
    tab: tab === 'search' ? 'search' : defaults.tab,
    group: panelGroups.find((mode) => mode === group) ?? defaults.group,
    order: panelOrders.find((mode) => mode === order) ?? defaults.order,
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
}));

export const searchPanelPersistence = bindStoreToKv<SearchPanelPreferences>(
  'search-panel',
  JSON.parse,
  (value) => {
    if (value) useSearchPanelStore.setState(value);
  },
  (value) => JSON.stringify(value),
  () => {
    const { enabled, tab, group, order, filters } = useSearchPanelStore.getState();
    return { enabled, tab, group, order, filters };
  },
  (fn) => useSearchPanelStore.subscribe(fn),
  sanitizeSearchPanel
);
