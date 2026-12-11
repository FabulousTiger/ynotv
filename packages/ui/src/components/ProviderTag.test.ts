import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProviderTag } from './ProviderTag';
import { CategoryChip } from './CategoryChip';

describe('ProviderTag', () => {
  it('renders the provider name and colour in a compact pill', () => {
    const html = renderToStaticMarkup(createElement(ProviderTag, {
      sourceId: 'provider',
      name: 'Sports TV',
      color: '#06b6d4',
      compact: true,
    }));
    expect(html).toContain('provider-tag-compact');
    expect(html).toContain('style="--c:#06b6d4"');
    expect(html).toContain('>Sports TV</span>');
  });

  it('renders nothing for an unknown provider', () => {
    expect(renderToStaticMarkup(createElement(ProviderTag, { sourceId: 'missing' }))).toBe('');
  });

  it('escapes the displayed provider name', () => {
    const html = renderToStaticMarkup(createElement(ProviderTag, {
      sourceId: 'provider',
      name: '<Sports & News>',
    }));
    expect(html).toContain('>&lt;Sports &amp; News&gt;</span>');
  });
});

describe('CategoryChip', () => {
  it('renders the full label in its title and escapes the text', () => {
    const html = renderToStaticMarkup(createElement(CategoryChip, { label: '<Sports & News>' }));
    expect(html).toContain('title="&lt;Sports &amp; News&gt;"');
    expect(html).toContain('>&lt;Sports &amp; News&gt;</span>');
  });

  it('renders nothing for a missing category', () => {
    expect(renderToStaticMarkup(createElement(CategoryChip, { label: null }))).toBe('');
  });
});
