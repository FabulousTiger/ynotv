import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import i18n from '../../i18n';
import type { SearchRow } from '../../services/searchModel';
import { ResultRow } from './ResultRow';
import { buildMatchPanelRows, mergeMatchRows } from '../../services/sports/matchPanel';

const row: SearchRow = {
  channel: { stream_id: 'one', source_id: 'p1', name: 'Sports 1', category_ids: [], direct_url: '' },
  key: 'p1::one', sourceId: 'p1', name: 'Sports 1', providerName: 'Provider A', categoryLabel: 'Sports',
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
    expect(html).toContain('>Provider A</span>');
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
    expect(html).toContain('>Provider A</span>');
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

  // The matched programme was only in the hover detail, so a row did not say which programme hit.
  it('shows the matched programme title on the row itself', () => {
    const html = renderRow({ ...row, matchedProgramTitle: 'Premier League: Hull City v Liverpool', nowProgramTitle: 'Studio' });
    expect(html).toMatch(/class="spp-row-line spp-row-programme"[^>]*>Premier League: Hull City v Liverpool</);
  });
});

describe('match rows', () => {
  it('carry the full matched guide title from the ranking to the row', () => {
    const title = 'Live: Saturday Night Football: Hull City v Liverpool';
    const ranked = [{ ...row.channel, stream_id: 'me', evidence: 'epg' as const, matchReason: 'Guide: Live: Saturday…', matchTitle: title }];
    const [m] = buildMatchPanelRows([], ranked);
    expect(m.programTitle).toBe(title);
    const merged = mergeMatchRows([], [m], (channel) => ({ ...row, channel, key: channel.stream_id, matchedProgramTitle: undefined }));
    expect(merged[0].matchedProgramTitle).toBe(title);
    expect((m.channel as unknown as Record<string, unknown>).matchTitle).toBeUndefined();
  });
});
