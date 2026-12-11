import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CellProviderTag } from './CellProviderTag';

const provider = { sourceId: 'iptv', name: 'Sports TV', color: '#06b6d4' };

describe('CellProviderTag', () => {
  it('shows a compact, coloured tag', () => {
    const html = renderToStaticMarkup(createElement(CellProviderTag, { ...provider, enabled: true }));
    expect(html).toContain('provider-tag-compact');
    expect(html).toContain('style="--c:#06b6d4"');
    expect(html).toContain('>Sports TV</span>');
    expect(html).not.toContain('multiview-provider-warning');
  });

  it('marks a conflict and uses the warning as the tag title', () => {
    const warning = 'Same provider, only 1 connection';
    const html = renderToStaticMarkup(createElement(CellProviderTag, { ...provider, enabled: true, warning }));
    expect(html).toContain('multiview-provider-warning');
    expect(html).toContain(`title="${warning}"`);
  });

  it('hides the tag when disabled even if the cell is in conflict', () => {
    expect(renderToStaticMarkup(createElement(CellProviderTag, {
      ...provider, enabled: false, warning: 'Same provider, only 1 connection',
    }))).toBe('');
  });
});
