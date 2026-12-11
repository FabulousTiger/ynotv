import { create } from 'zustand';
import { bindStoreToKv } from './persistToKv';

export type SearchPanelTab = 'info' | 'search';

interface SearchPanelPreferences {
  enabled: boolean;
  tab: SearchPanelTab;
}

interface SearchPanelState extends SearchPanelPreferences {
  setEnabled: (enabled: boolean) => void;
  setTab: (tab: SearchPanelTab) => void;
}

const defaults: SearchPanelPreferences = { enabled: false, tab: 'info' };

export function sanitizeSearchPanel(value: unknown): SearchPanelPreferences {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ...defaults };
  }
  const { enabled, tab } = value as Record<string, unknown>;
  return {
    enabled: enabled === true,
    tab: tab === 'search' ? 'search' : defaults.tab,
  };
}

export const useSearchPanelStore = create<SearchPanelState>()((set) => ({
  ...defaults,
  setEnabled: (enabled) => set({ enabled }),
  setTab: (tab) => set({ tab }),
}));

export const searchPanelPersistence = bindStoreToKv<SearchPanelPreferences>(
  'search-panel',
  JSON.parse,
  (value) => {
    if (value) useSearchPanelStore.setState(value);
  },
  (value) => JSON.stringify(value),
  () => {
    const { enabled, tab } = useSearchPanelStore.getState();
    return { enabled, tab };
  },
  (fn) => useSearchPanelStore.subscribe(fn),
  sanitizeSearchPanel
);
