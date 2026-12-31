import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { beforeEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildProviderStyles } from '../../hooks/useProviderStyles';
import i18n from '../../i18n';
import { manualKey, type SearchRow } from '../../services/searchModel';
import { useSearchPanelStore } from '../../stores/searchPanelStore';
import { useSportsStreamFilterStore } from '../../stores/sportsStreamFilterStore';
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
vi.mock('../../stores/sportsStreamFilterStore', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../stores/sportsStreamFilterStore')>();
  const store = original.useSportsStreamFilterStore;
  type State = ReturnType<typeof store.getState>;
  return {
    ...original,
    useSportsStreamFilterStore: Object.assign((select: (state: State) => unknown = (state) => state) => select(store.getState()), store),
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

const rows = [row('a', 'Provider A'), row('b', 'Provider B')];

function render(results = rows, probeState: Record<string, unknown> = {}, extra: { matchLoading?: boolean; layout?: 'main' | 'sbs' } = {}) {
  return renderToStaticMarkup(createElement(I18nextProvider, { i18n }, createElement(SearchProbePanel, {
    rows: results, query: 'sports', scope: 'both', providerStyles: buildProviderStyles([]),
    probe: {
      effective: {}, probingIds: {}, running: false, startedAt: null, endedAt: null, currentName: '',
      elapsedSec: 0, doneCount: 0, total: results.length, queuedDone: 0, queuedTotal: 0, start: async () => {}, stop: () => {},
      reprobe: () => {}, clearCache: () => {}, ...probeState,
    },
    onPlayMain: () => {}, onSendToSlot: () => {}, canSendToSlot: () => true, ...extra,
  })));
}

beforeEach(() => useSearchPanelStore.setState(useSearchPanelStore.getInitialState()));

it('lists a match search in the showing and might groups, with reasons, above the other results', () => {
  const showing = { ...row('a', 'Provider A'), matchGroup: 'showing' as const, matchRank: 2, matchReason: 'TV GB: Sky Sports Cricket', name: 'UK: Sky Sports Cricket', language: 'en' };
  const first = { ...row('c', 'Provider A'), matchGroup: 'showing' as const, matchRank: 1, matchReason: 'EPG: Arsenal v Brighton', language: 'en' };
  const might = { ...row('b', 'Provider B'), matchGroup: 'might' as const, matchRank: 6, matchReason: 'Rights NO: Viaplay', language: 'no' };
  // Before probing the evidence order holds: the guide naming the match above the listing.
  const html = render([showing, might, first, row('d', 'Provider B')].map((r) => ({ ...r, probe: undefined })));
  expect(html).toMatch(/Showing this match[^]*EPG: Arsenal v Brighton[^]*TV GB: Sky Sports Cricket[^]*Might show it[^]*Rights NO: Viaplay[^]*Other search results[^]*Channel d/);
  expect(html).toContain('aria-label="Stream language"');
  expect(render()).not.toContain('Showing this match');
});

it('applies the stream language filter to both match groups and the other results', () => {
  useSportsStreamFilterStore.setState({ languageGroups: ['no'] });
  try {
    const html = render([
      { ...row('a', 'Provider A'), matchGroup: 'showing' as const, matchRank: 1, matchReason: 'TV GB: Sky', language: 'en' },
      { ...row('b', 'Provider B'), matchGroup: 'might' as const, matchRank: 6, matchReason: 'Rights NO: Viaplay', language: 'no' },
      { ...row('c', 'Provider B'), name: 'NO: TV 2 Sport 1', channel: { ...row('c', 'Provider B').channel, name: 'NO: TV 2 Sport 1' } },
    ]);
    expect(html).not.toContain('TV GB: Sky');
    expect(html).toContain('Rights NO: Viaplay');
    expect(html).toContain('NO: TV 2 Sport 1');
  } finally {
    useSportsStreamFilterStore.setState({ languageGroups: [] });
  }
});

// Review 2026-12-24: the language filter dropped the user's linked channels and match rows of unknown language.
it('keeps linked channels and unknown-language match rows under a language filter', () => {
  useSportsStreamFilterStore.setState({ languageGroups: ['no'] });
  try {
    const html = render([
      { ...row('l', 'Provider A'), matchGroup: 'showing' as const, matchRank: 0, matchReason: 'Linked: Hull', language: 'en' },
      { ...row('u', 'Provider A'), matchGroup: 'showing' as const, matchRank: 2, matchReason: 'TV ZZ: Unknown', name: 'Event 7', channel: { ...row('u', 'Provider A').channel, name: 'Event 7' } },
      { ...row('g', 'Provider B'), matchGroup: 'showing' as const, matchRank: 2, matchReason: 'TV GB: Sky', language: 'en' },
      { ...row('p', 'Provider B'), name: 'Plain 9', channel: { ...row('p', 'Provider B').channel, name: 'Plain 9' } },
    ]);
    expect(html).toContain('Linked: Hull');
    expect(html).toContain('TV ZZ: Unknown');
    expect(html).not.toContain('TV GB: Sky');
    expect(html).not.toContain('Plain 9');
  } finally {
    useSportsStreamFilterStore.setState({ languageGroups: [] });
  }
});

// Review 2026-12-24: Probe & rank ran on the text rows while the match rows were still loading.
it('disables Probe & rank while the match rows load', () => {
  const button = (html: string) => /<button type="button" class="spp-primary"[^>]*>/.exec(html)?.[0] ?? '';
  expect(button(render(rows, {}, { matchLoading: true }))).toContain('disabled');
  expect(button(render(rows))).not.toContain('disabled');
});

it('keeps probe order inside a match group once rows are probed', () => {
  const dead = { ...row('a', 'Provider A'), matchGroup: 'showing' as const, matchRank: 1, probe: { ...row('a', 'S').probe!, status: 'dead' as const, height: undefined } };
  const alive = { ...row('b', 'Provider B'), matchGroup: 'showing' as const, matchRank: 2 };
  expect(render([dead, alive])).toMatch(/Channel b[^]*Channel a/);
});

it('hides the grouping header and split view when there is only one group', () => {
  for (const mode of ['provider', 'category', 'event'] as const) {
    useSearchPanelStore.getState().setGroup(mode);
    const html = render(rows.slice(0, 1));
    expect(html).not.toContain('spp-group-heading');
    expect(html).not.toContain('spp-provider-pane');
    expect(html).toMatch(/class="spp-results">/);
    expect(html.match(/class="spp-row-main"/g)).toHaveLength(1);
  }
});

it('renders a header and an independent scroll region for each provider', () => {
  useSearchPanelStore.getState().setGroup('provider');
  const html = render();
  expect(html.match(/class="spp-pane-header"/g)).toHaveLength(2);
  expect(html.match(/class="spp-pane-scroll"/g)).toHaveLength(2);
  expect(html.match(/aria-expanded="true"/g)).toHaveLength(2);
  expect(html.match(/Best <span class="spp-badge">1080p/g)).toHaveLength(2);
  expect(html.match(/role="separator"/g)).toHaveLength(1);
  expect(html).toContain('role="region" aria-label="Provider A"');
  expect(html).toContain('role="region" aria-label="Provider B"');
  expect(render(rows.slice(0, 1))).not.toContain('role="separator"');
});

it('shows connection and last sync status for providers independently of filters', () => {
  const state = useSearchPanelStore.getState();
  state.setFilters({ ...state.filters, providers: ['a'] });
  const html = render();
  expect(html).toMatch(/aria-label="Provider status"[^]*Provider A[^]*in use 1\/1[^]*Synced [^]*Provider B[^]*>free</);
  expect(html).not.toContain('Channel b');
});

it('renders compact filters and keeps the category in row tooltips', () => {
  useSearchPanelStore.getState().setCompact(true);
  const html = render();
  expect(html).toContain('class="search-probe-panel spp-compact"');
  expect(html).toContain('<details class="spp-filter-dropdown">');
  expect(html).toContain('Filters (0 active)');
  const state = useSearchPanelStore.getState();
  state.setFilters({ ...state.filters, providers: ['a'], hd: true });
  expect(render()).toContain('Filters (2 active)');
  expect(html.match(/class="spp-row-main"[^>]*title="Channel [ab]\nSports\nProvider [AB], 1080p"/g)).toHaveLength(2);
  expect(html).not.toContain('class="category-chip"');
  expect(html).not.toContain('badges"');
});

// Every HD/FHD/RAW copy of a station used to be its own row; country copies must stay apart.
it('shows the lead and a different measured resolution, while keeping countries separate', () => {
  const copy = (id: string, name: string, height?: number) => ({ ...row(id, 'Provider A'), name, channel: { ...row(id, 'Provider A').channel, name },
    probe: height ? { ...row(id, 'Provider A').probe!, height } : undefined });
  const html = render([copy('x1', 'UK: Sky Sports F1 HD', 720), copy('x2', 'UK: SKY SPORTS F1 FHD', 1080), copy('n1', 'NO: Sky Sports F1 HD')]);
  expect(html).toContain('UK: SKY SPORTS F1 FHD');
  expect(html).toContain('UK: Sky Sports F1 HD');
  expect(html).toContain('NO: Sky Sports F1 HD');
  expect(html).toContain('spp-row-variant');
  expect(html).not.toContain('spp-variants');
});

it('orders every visible measured copy with the other stations in quality and manual order', () => {
  const feed = (id: string, name: string, height: number) => {
    const base = row(id, 'Provider A');
    return { ...base, name, channel: { ...base.channel, name }, probe: { ...base.probe!, height } };
  };
  const results = [
    feed('high', 'UK: Sky Sports F1 FHD', 1080),
    feed('low', 'UK: Sky Sports F1 SD', 480),
    feed('other', 'UK: TNT Sports 1 HD', 720),
    feed('dupe', 'UK: Sky Sports F1 RAW', 480),
  ];
  const titles = (html: string) => [...html.matchAll(/class="spp-row-main"[^>]*title="([^\n]+)/g)].map((match) => match[1]);
  const quality = render(results);
  expect(titles(quality)).toEqual([results[0].name, results[2].name, results[3].name]);
  expect(quality).toMatch(/aria-expanded="false"[^>]*>\+1</);
  useSearchPanelStore.getState().setOrder('manual');
  useSearchPanelStore.getState().setManualOrder(manualKey('sports', 'both', 'none', 'all'), ['low', 'other', 'high']);
  expect(titles(render(results))).toEqual([results[1].name, results[2].name, results[0].name]);
});

it('folds equivalent copies under one chip in both match and plain searches', () => {
  const copies = (n: number, extra: Partial<SearchRow>) => Array.from({ length: n }, (_, i) => {
    const base = row(`k${i}`, i % 2 ? 'Provider B' : 'Provider A');
    const name = 'UK: Sky Sports Main Event HD';
    return { ...base, name, channel: { ...base.channel, name }, categoryLabel: `Category ${i}`, ...extra };
  });
  const count = (html: string) => html.match(/spp-row-variant/g)?.length ?? 0;
  const match = { matchGroup: 'showing' as const, matchRank: 1 };

  const many = render(copies(30, match));
  expect(count(many)).toBe(0);
  expect(many).not.toContain('Show all (');
  expect(many).toMatch(/aria-expanded="false"[^>]*>\+29</);

  const few = render(copies(5, match));
  expect(count(few)).toBe(0);
  expect(few).not.toContain('Show all (');
  expect(few).toMatch(/aria-expanded="false"[^>]*>\+4</);
  expect(few).toContain('1080p');

  const other = render(copies(30, {}));
  expect(count(other)).toBe(0);
  expect(other).toMatch(/aria-expanded="false"[^>]*>\+29</);
});

it('folds equivalent rows across providers even when provider grouping is active', () => {
  useSearchPanelStore.getState().setGroup('provider');
  const name = 'NO: V Sport 1';
  const html = render(rows.map((item) => ({ ...item, name, channel: { ...item.channel, name } })));
  expect(html.match(/class="spp-row-main"/g)).toHaveLength(1);
  expect(html).toMatch(/aria-expanded="false"[^>]*>\+1</);
  expect(html).toContain('Provider B');
});

it('folds equivalent measured copies across match groups', () => {
  const name = 'NO: V Sport 1';
  const html = render(rows.map((item, index) => ({
    ...item, name, channel: { ...item.channel, name },
    matchGroup: index ? 'might' : 'showing', matchRank: index,
  })));
  expect(html.match(/class="spp-row-main"/g)).toHaveLength(1);
  expect(html).toMatch(/Showing this match[^]*aria-expanded="false"[^>]*>\+1</);
});

it('plays from the row, offers an icon to re-probe and only shows slot 2 in multiview', () => {
  const single = render();
  expect(single).toMatch(/class="spp-row-main" aria-label="Channel a"/);
  expect(single).not.toContain('Play on main player');
  expect(single).not.toContain('Send to player 2');
  expect(single).toMatch(/class="spp-chip spp-reprobe"[^>]*><svg/);
  expect(render(rows, {}, { layout: 'sbs' })).toMatch(/aria-label="Send to player 2">2</);
});

it('shows Live only for mixed results and displays one distinct programme line', () => {
  const live = { ...row('a', 'Provider A'), match: 'live' as const, matchReason: 'Channel name',
    matchedProgramTitle: 'Fulham vs Arsenal', nowProgramTitle: 'Fulham vs Arsenal' };
  expect(render([live])).not.toContain('spp-live');
  const mixed = render([live, rows[1]]);
  expect(mixed.match(/spp-live/g)).toHaveLength(1);
  expect(mixed.match(/class="spp-row-programme">Fulham vs Arsenal/g)).toHaveLength(1);
  expect(mixed).not.toContain('Channel name');
});

it('progress counts only the queued rows, not cached ones', () => {
  const html = render(rows, { running: true, doneCount: 2, total: 2, queuedDone: 0, queuedTotal: 1, startedAt: 1 });
  expect(html).toContain('aria-valuemax="1"');
  expect(html).toContain('aria-valuenow="0"');
});

// Filters kept from an earlier search emptied a new one without saying so.
it('says how many rows the filters hide, with a Clear button', () => {
  const state = useSearchPanelStore.getState();
  state.setFilters({ ...state.filters, status: ['dead'] });
  const html = render();
  expect(html).toMatch(/class="spp-hidden-note"[^>]*>2 hidden by filters -<button[^>]*>Clear</);
  state.setFilters({ ...state.filters, status: [] });
  expect(render()).not.toContain('hidden by filters');
});

// Opening the filters in a narrow panel covered the panel and hid every other child, results included.
it('open filters never cover or hide the results', () => {
  const css = readFileSync(join(__dirname, 'SearchProbePanel.css'), 'utf-8');
  const open = /\.spp-filter-dropdown\[open\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  expect(open).not.toMatch(/position:\s*absolute|inset:/);
  expect(css).not.toMatch(/:has\(>\s*\.spp-filter-dropdown\[open\]\)[^{]*\{[^}]*visibility:\s*hidden/);
});

it('offers Play best for the best alive row once a ranking run has ended', () => {
  expect(render()).not.toContain('Play best');
  const html = render(rows, { endedAt: 2, startedAt: 1 });
  expect(html).toMatch(/class="spp-primary spp-play-best" title="Channel a"[^>]*>Play best</);
});

// The group heading counted every copy while the group showed one row per station.
it('counts a match group per station, as its rows show it', () => {
  const copy = (id: string, name: string) => ({ ...row(id, 'Provider A'), name, matchGroup: 'showing' as const, matchRank: 1, channel: { ...row(id, 'Provider A').channel, name } });
  expect(render([copy('m1', 'UK: Sky Sports Main Event HD'), copy('m2', 'UK: Sky Sports Main Event FHD')])).toMatch(/Showing this match<span class="spp-group-count">1 result</);
});
