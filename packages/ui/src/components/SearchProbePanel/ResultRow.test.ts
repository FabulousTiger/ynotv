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
    row: result, probing: false, canSend, showLiveBadge: true,
    onPlay: () => {}, onSend: () => {}, onReprobe: () => {},
  })));
}

describe('ResultRow', () => {
  it('renders the quality and live badges with provider metadata and programme detail in the tooltip', () => {
    const html = renderRow(row);
    expect(html).toContain('class="spp-row-provider"');
    expect(html).toContain('>Provider A</span>');
    expect(html).toContain('title="Sports 1\nSports\n');
    expect(html).toContain('>LIVE</span>');
    expect(html).toContain('>1080p</span>');
    expect(html).toContain('>50 fps</span>');
    const descriptionId = /aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(descriptionId).toBeTruthy();
    expect(html).toContain(`<span id="${descriptionId}" hidden="">Provider A, 1080p, 50 fps`);
    expect(html).toMatch(/title="Sports 1\nSports\nProvider A, 1080p, 50 fps[^"]*"/);
    expect(html).toContain('Now: The match');
    expect(html).toContain('Next: Highlights');
  });

  it('shows the station name with the raw event name and category in the tooltip', () => {
    const name = 'Fulham vs Arsenal @ Dec 30 8:20 PM :Viaplay NO 04';
    const html = renderRow({ ...row, name, channel: { ...row.channel, name }, categoryLabel: 'NO| VIAPLAY PPV' });
    expect(html).toContain('aria-label="Viaplay NO 04"');
    expect(html).toContain(`title="${name}\nNO| VIAPLAY PPV\n`);
    expect(html).not.toContain('class="category-chip"');
  });

  it('dims a dead row and shows its localized reason', () => {
    const html = renderRow({ ...row, probe: { ...row.probe!, video_bitrate_kbps: 50 } });
    expect(html).toContain('class="spp-row spp-row-dead"');
    expect(html).toContain('class="spp-badge spp-quality spp-quality-dead" title="No signal">Dead');
  });

  it('hides player 2 when unavailable and uses the row for main play', () => {
    const html = renderRow(row, false);
    expect(html).not.toContain('Send to player 2');
    expect(html).not.toContain('class="spp-play"');
    expect(html).toMatch(/<button type="button" class="spp-row-main" aria-label="Sports 1"/);
  });

  // The matched programme was only in the hover detail, so a row did not say which programme hit.
  it('shows the matched programme title on the row itself', () => {
    const html = renderRow({ ...row, matchedProgramTitle: 'Premier League: Hull City v Liverpool', nowProgramTitle: 'Studio' });
    expect(html).toMatch(/class="spp-row-line spp-row-meta"[^]*class="spp-row-programme">Premier League: Hull City v Liverpool</);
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
