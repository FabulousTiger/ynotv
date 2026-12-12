import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import i18n from '../i18n';
import { InfoPaneTabs } from './InfoPaneTabs';
import { readFileSync } from 'node:fs';

function renderTabs(tab: 'info' | 'search', instance = i18n) {
  return renderToStaticMarkup(createElement(
    I18nextProvider,
    { i18n: instance },
    createElement(InfoPaneTabs, { id: 'guide', tab, onTabChange: () => {} }),
  ));
}

describe('InfoPaneTabs', () => {
  it('removes both centering spacers only when the pane contains tabs', () => {
    const pane = '.guide-info-pane:has(> .info-pane-tabbed)';
    const css = readFileSync(new URL('./InfoPaneTabs.css', import.meta.url), 'utf8');
    expect(css.replace(/\s+/g, ' ')).toContain(
      `${pane}::before, ${pane}::after { content: none; }`,
    );
  });

  it('renders both tabs and their tab list', () => {
    const html = renderTabs('info');
    expect(html).toContain('role="tablist" aria-label="Guide info pane"');
    expect(html.match(/role="tab"/g)).toHaveLength(2);
    expect(html).toContain('>Info</button>');
    expect(html).toContain('>Search &amp; probe</button>');
  });

  it('marks only the active tab as aria-selected', () => {
    const info = renderTabs('info');
    expect(info).toMatch(/id="guide-info"[^>]*aria-selected="true"/);
    expect(info).toMatch(/id="guide-search"[^>]*aria-selected="false"/);

    const search = renderTabs('search');
    expect(search).toMatch(/id="guide-info"[^>]*aria-selected="false"/);
    expect(search).toMatch(/id="guide-search"[^>]*aria-selected="true"/);
  });

  it('uses localized labels from the active language', async () => {
    const instance = createInstance();
    await instance.init({
      lng: 'fr',
      resources: {
        fr: {
          common: {
            infoPaneTabsLabel: 'Volet du guide',
            infoPaneTabInfo: 'Informations',
            infoPaneTabSearch: 'Chercher et sonder',
          },
        },
      },
    });
    const html = renderTabs('search', instance);
    expect(html).toContain('aria-label="Volet du guide"');
    expect(html).toContain('>Informations</button>');
    expect(html).toContain('>Chercher et sonder</button>');
  });
});
