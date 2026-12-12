import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { searchColumnGeometry } from '../useSearchColumn';

describe('search column', () => {
  it('spans from the video edge to the panel edge, starting at the top section', () => {
    expect(searchColumnGeometry({ top: 48, right: 1264 }, { top: 48, right: 1264 }, { top: 48, right: 808 }))
      .toEqual({ top: 0, width: 456 });
  });

  it('never goes negative', () => {
    expect(searchColumnGeometry({ top: 48, right: 800 }, { top: 40, right: 800 }, { top: 40, right: 900 }))
      .toEqual({ top: 0, width: 0 });
  });

  it('narrows the guide and stretches the pane to the bottom', () => {
    const css = readFileSync(new URL('../../components/InfoPaneTabs.css', import.meta.url), 'utf8');
    expect(css).toMatch(/search-full-height > \.guide-grid-section\s*\{[^}]*margin-right: var\(--search-column-width/);
    expect(css).toMatch(/search-full-height > \.guide-top-section > \.guide-info-pane\s*\{[^}]*bottom: 0/);
  });
});
