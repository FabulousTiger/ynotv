import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

vi.mock('../../db', () => ({ db: {} }));
vi.mock('../../services/sports', () => ({ formatEventTime: () => '16:00' }));
vi.mock('./useListedBroadcasters', () => ({ useListedBroadcasters: () => [] }));
vi.mock('./FavoriteTeamStar', () => ({ FavoriteTeamStar: () => null }));
vi.mock('../../stores/teamChannelLinksStore', () => ({ useTeamChannelLinks: () => ({ ensureLoaded: () => {} }), useTeamLinks: () => [] }));
vi.mock('../../stores/uiStore', () => ({
  useSportsSelectedChannels: () => ({}), useSetSportsSelectedChannel: () => () => {}, useEpgClockFormat: () => '24h',
}));

import { GameCard } from './GameCard';

it('marks ESPN\'s streaming names as streaming only when no guide lists the match', () => {
  const html = renderToStaticMarkup(createElement(GameCard, {
    event: {
      id: '1', title: 'Alpha v Beta', status: 'scheduled', startTime: new Date('2026-12-26T15:00:00Z'),
      homeTeam: { id: 'h', name: 'Alpha' }, awayTeam: { id: 'a', name: 'Beta' }, league: { id: 'soccer-eng.2', name: 'Example', sport: 'soccer' },
      channels: [{ name: 'ESPN+' }, { name: 'ESPN2' }],
    } as any,
  }));
  expect(html).toContain('ESPN+ (streaming only)');
  expect(html).toMatch(/>ESPN2</);
});
