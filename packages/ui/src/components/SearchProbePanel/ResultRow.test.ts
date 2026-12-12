import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import i18n from '../../i18n';
import type { SearchRow } from '../../services/searchModel';
import { ResultRow } from './ResultRow';

const row: SearchRow = {
  channel: { stream_id: 'one', source_id: 'p1', name: 'Sports 1', category_ids: [], direct_url: '' },
  key: 'p1::one', sourceId: 'p1', name: 'Sports 1', providerName: 'Strong', categoryLabel: 'Sports',
  match: 'live', matchedProgramTitle: 'The match', nextProgramTitle: 'Highlights',
  probe: { stream_id: 'one', source_id: 'p1', name: 'Sports 1', url: '', status: 'alive', height: 1080, fps: 50 },
};

function renderRow(result: SearchRow, canSend = true) {
  return renderToStaticMarkup(createElement(I18nextProvider, { i18n }, createElement(ResultRow, {
    row: result, color: '#06b6d4', probing: false, canSend,
    onPlay: () => {}, onSend: () => {}, onReprobe: () => {},
  })));
}

describe('ResultRow', () => {
  it('renders the provider, category, live and quality chips with programme detail on the play control', () => {
    const html = renderRow(row);
    expect(html).toContain('class="provider-tag provider-tag-compact"');
    expect(html).toContain('>Strong</span>');
    expect(html).toContain('class="category-chip" title="Sports"');
    expect(html).toContain('>LIVE</span>');
    expect(html).toContain('>1080p</span>');
    expect(html).toContain('>50 fps</span>');
    expect(html).toContain('aria-describedby=');
    expect(html).toContain('Now: The match');
    expect(html).toContain('Next: Highlights');
  });

  it('keeps provider and category visible in compact rows', () => {
    const html = renderToStaticMarkup(createElement(I18nextProvider, { i18n }, createElement(ResultRow, {
      row, color: '#06b6d4', probing: false, canSend: true, compact: true,
      onPlay: () => {}, onSend: () => {}, onReprobe: () => {},
    })));
    expect(html).toContain('>Strong</span>');
    expect(html).toContain('class="category-chip" title="Sports"');
  });

  it('dims a dead row and shows its localized reason', () => {
    const html = renderRow({ ...row, probe: { ...row.probe!, video_bitrate_kbps: 50 } });
    expect(html).toContain('class="spp-row spp-row-dead"');
    expect(html).toContain('class="spp-badge spp-dead-reason">No signal');
  });

  it('disables player 2 with a layout tooltip while keeping main play available', () => {
    const html = renderRow(row, false);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*title="Player 2 is unavailable in this layout"[^>]*>2<\/button>/);
    expect(html).toMatch(/<button type="button" class="spp-play" title="Play on main player"[^>]*>1<\/button>/);
  });
});
