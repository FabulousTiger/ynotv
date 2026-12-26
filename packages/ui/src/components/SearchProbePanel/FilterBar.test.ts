import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { buildProviderStyles } from '../../hooks/useProviderStyles';
import type { SearchRow } from '../../services/searchModel';
import { emptyPanelFilters } from '../../stores/searchPanelStore';
import { FilterBar } from './FilterBar';

vi.mock('../../stores/persistToKv', () => ({ bindStoreToKv: vi.fn() }));

function row(id: string, sourceId: string, providerName: string, categoryLabel: string): SearchRow {
  return {
    channel: { stream_id: id, source_id: sourceId, name: id, direct_url: '', category_ids: [] },
    key: id, sourceId, providerName, categoryLabel, name: id, match: 'name',
  };
}

it('FilterBar renders counts from the supplied rows, including provider color, category and quality', () => {
  const first = row('one', 'p1', 'Provider A', 'Sports');
  const html = renderToStaticMarkup(createElement(I18nextProvider, { i18n }, createElement(FilterBar, {
    rows: [
      { ...first, match: 'live', probe: {
        stream_id: 'one', source_id: 'p1', name: 'one', url: '', status: 'alive', fps: 50, height: 1080,
      } },
      row('two', 'p1', 'Provider A', 'Sports'),
      { ...row('three', 'p2', 'Provider B', 'News'), match: 'upcoming' },
    ],
    filters: { ...emptyPanelFilters, providers: ['p1'] },
    providerStyles: buildProviderStyles([{ id: 'p1', name: 'Provider A', tag_color: '#06b6d4' }]),
    onChange: () => {},
  })));

  expect(html).toMatch(/aria-pressed="true"><span[^>]*style="--c:#06b6d4"[^>]*title="Provider A \(2\)"/);
  for (const text of [
    'Provider B (1)', 'Airing now (1)', 'Upcoming (1)', 'Name only (1)', 'Alive (1)', 'Dead (0)', 'Waiting (2)',
    '≥ 50 fps (1)', '≥ 1080p (1)', 'All (2)', 'News (1)', 'Sports (2)',
  ]) {
    expect(html).toContain(text);
  }
});
