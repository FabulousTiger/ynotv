import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { beforeEach, expect, it, vi } from 'vitest';
import { buildProviderStyles } from '../../hooks/useProviderStyles';
import i18n from '../../i18n';
import type { SearchRow } from '../../services/searchModel';
import { useSearchPanelStore } from '../../stores/searchPanelStore';
import { SearchProbePanel } from './SearchProbePanel';

vi.mock('../../stores/persistToKv', () => ({ bindStoreToKv: vi.fn() }));
vi.mock('../../stores/searchPanelStore', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../stores/searchPanelStore')>();
  const store = original.useSearchPanelStore;
  type State = ReturnType<typeof store.getState>;
  return {
    ...original,
    useSearchPanelStore: Object.assign((select: (state: State) => unknown = (state) => state) => select(store.getState()), store),
  };
});
vi.mock('../../hooks/useProviderConnections', () => ({
  useProviderConnections: () => ({ a: { playing: [{ purpose: 'main' }], free: false, probing: false, limit: 1 } }),
}));
vi.mock('../../hooks/useChannels', () => ({
  useSyncStatus: () => [{ source_id: 'a', last_synced: '2026-12-10T12:00:00Z' }],
}));

function row(sourceId: string, providerName: string): SearchRow {
  return {
    channel: { stream_id: sourceId, source_id: sourceId, name: `Channel ${sourceId}`, category_ids: [], direct_url: '' },
    key: sourceId, name: `Channel ${sourceId}`, sourceId, providerName, categoryLabel: 'Sports', match: 'name',
    probe: { stream_id: sourceId, source_id: sourceId, name: sourceId, url: '', status: 'alive', height: 1080 },
  };
}

const rows = [row('a', 'Strong'), row('b', 'Trex')];

function render(results = rows) {
  return renderToStaticMarkup(createElement(I18nextProvider, { i18n }, createElement(SearchProbePanel, {
    rows: results, query: 'sports', scope: 'both', providerStyles: buildProviderStyles([]),
    probe: {
      effective: {}, probingIds: {}, running: false, startedAt: null, endedAt: null, currentName: '',
      elapsedSec: 0, doneCount: 0, total: results.length, start: async () => {}, stop: () => {},
      reprobe: () => {}, clearCache: () => {},
    },
    onPlayMain: () => {}, onSendToSlot: () => {}, canSendToSlot: () => true,
  })));
}

beforeEach(() => useSearchPanelStore.setState(useSearchPanelStore.getInitialState()));

it('renders a header and an independent scroll region for each provider', () => {
  useSearchPanelStore.getState().setGroup('provider');
  const html = render();
  expect(html.match(/class="spp-pane-header"/g)).toHaveLength(2);
  expect(html.match(/class="spp-pane-scroll"/g)).toHaveLength(2);
  expect(html.match(/aria-expanded="true"/g)).toHaveLength(2);
  expect(html.match(/Best <span class="spp-badge">1080p/g)).toHaveLength(2);
  expect(html.match(/role="separator"/g)).toHaveLength(1);
  expect(html).toContain('role="region" aria-label="Strong"');
  expect(html).toContain('role="region" aria-label="Trex"');
  expect(render(rows.slice(0, 1))).not.toContain('role="separator"');
});

it('shows connection and last sync status for providers independently of filters', () => {
  const state = useSearchPanelStore.getState();
  state.setFilters({ ...state.filters, providers: ['a'] });
  const html = render();
  expect(html).toMatch(/aria-label="Provider status"[^]*Strong[^]*in use 1\/1[^]*Synced [^]*Trex[^]*>free</);
  expect(html).not.toContain('Channel b');
});

// Compact rows used to collapse the chips into a count, which hid the provider and category.
it('renders compact filters and rows that still show the category', () => {
  useSearchPanelStore.getState().setCompact(true);
  const html = render();
  expect(html).toContain('class="search-probe-panel spp-compact"');
  expect(html).toContain('<details class="spp-filter-dropdown">');
  expect(html).toContain('Filters (0 active)');
  const state = useSearchPanelStore.getState();
  state.setFilters({ ...state.filters, providers: ['a'], hd: true });
  expect(render()).toContain('Filters (2 active)');
  expect(html.match(/class="category-chip"/g)).toHaveLength(2);
  expect(html).not.toContain('badges"');
});
