import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const FIX = join(__dirname, 'fixtures');
const ALL = JSON.parse(readFileSync(join(FIX, 'espn-liverpool-all-fixtures.json'), 'utf-8'));
const LEAGUE = JSON.parse(readFileSync(join(FIX, 'espn-liverpool-eng1-schedule.json'), 'utf-8'));

vi.mock('../client', async (orig) => {
  const actual: any = await orig();
  return {
    ...actual,
    fetchJson: vi.fn(async (url: string) => (url.includes('/soccer/all/teams/364/schedule?fixture=true') ? ALL : LEAGUE)),
  };
});

import type { SportsEvent } from '@ynotv/core';
import { eventInvolvesTeam } from '../../../components/sports/favoritesMatch';
import { matchesFavorite, type FavoriteTeam } from '../../../stores/sportsFavoritesStore';
import { splitFavoriteEvents, sameTeamIdSpace, groupEventsByDay } from '../favoriteEvents';
import { getTeamSchedule } from '../teams';

const ev = (id: string, leagueId: string, homeId: string, awayId: string): SportsEvent => ({
  id,
  title: id,
  homeTeam: { id: homeId, name: `T${homeId}`, leagueId },
  awayTeam: { id: awayId, name: `T${awayId}`, leagueId },
  league: { id: leagueId, name: leagueId, sport: leagueId.startsWith('soccer-') ? 'soccer' : leagueId },
  startTime: new Date('2027-01-09T17:15:00Z'),
  status: 'scheduled',
  channels: [],
}) as SportsEvent;

const liverpool: FavoriteTeam = { id: '364', name: 'Liverpool', leagueId: 'soccer-eng.1', addedAt: 1 };
const nuggets: FavoriteTeam = { id: '7', name: 'Denver Nuggets', leagueId: 'nba', addedAt: 2 };

describe('favourite teams across competitions', () => {
  it('matches a soccer favourite in cup and European ties (ESPN soccer ids are global)', () => {
    expect(eventInvolvesTeam(ev('fa', 'soccer-eng.fa', '393', '364'), liverpool)).toBe(true);
    expect(eventInvolvesTeam(ev('ucl', 'soccer-uefa.champions', '110', '364'), liverpool)).toBe(true);
    expect(matchesFavorite(liverpool, '364', 'soccer-eng.league_cup')).toBe(true);
  });

  it('still keeps US leagues apart (same id, different sport)', () => {
    expect(eventInvolvesTeam(ev('nfl', 'nfl', '7', '12'), nuggets)).toBe(false);
    expect(matchesFavorite(nuggets, '7', 'nfl')).toBe(false);
    expect(sameTeamIdSpace('nba', 'soccer-eng.1')).toBe(false);
    expect(sameTeamIdSpace(undefined, 'soccer-eng.1')).toBe(false);
  });

  it('lists favourite fixtures first and keeps the rest in order', () => {
    const events = [ev('a', 'soccer-eng.1', '1', '2'), ev('b', 'soccer-eng.fa', '364', '3'), ev('c', 'nba', '7', '9'), ev('d', 'nfl', '7', '8')];
    const { favoriteEvents, otherEvents } = splitFavoriteEvents(events, [liverpool, nuggets], eventInvolvesTeam);
    expect(favoriteEvents.map((e) => e.id)).toEqual(['b', 'c']);
    expect(otherEvents.map((e) => e.id)).toEqual(['a', 'd']);
  });
});

describe('getTeamSchedule for soccer', () => {
  beforeAll(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-23T12:00:00Z'));
  });
  afterAll(() => vi.useRealTimers());

  it('adds the team\'s cup and European fixtures with their own league ids (real ESPN data)', async () => {
    const { upcoming } = await getTeamSchedule('364', 'soccer-eng.1');
    const leagues = upcoming.map((e) => e.league.id);
    expect(leagues).toEqual(expect.arrayContaining(['soccer-eng.1', 'soccer-eng.fa', 'soccer-eng.league_cup', 'soccer-uefa.champions']));
    const fa = upcoming.find((e) => e.league.id === 'soccer-eng.fa');
    expect(fa?.league.name).toBe('FA Cup');
    expect(eventInvolvesTeam(fa!, liverpool)).toBe(true);
    expect(new Set(upcoming.map((e) => e.id)).size).toBe(upcoming.length);
    const times = upcoming.map((e) => e.startTime.getTime());
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  it('asks for the league and the cup fixture lists at the same time', async () => {
    const { fetchJson } = await import('../client');
    const mock = vi.mocked(fetchJson);
    mock.mockClear();
    const pending = getTeamSchedule('364', 'soccer-eng.1');
    // Both requests are started before either answer is awaited.
    expect(mock).toHaveBeenCalledTimes(2);
    await pending;
  });
});

describe('Your teams section dates', () => {
  it('splits favourite fixtures by day so each card has its date above it', () => {
    const ev = (id: string, iso: string) => ({ id, startTime: new Date(iso) }) as unknown as SportsEvent;
    const groups = groupEventsByDay([ev('a', '2026-12-26T12:30:00'), ev('b', '2026-12-26T20:00:00'), ev('c', '2026-12-30T19:30:00')]);
    expect(groups.map((g) => [g.day.getDate(), g.events.map((e) => e.id)])).toEqual([[26, ['a', 'b']], [30, ['c']]]);
  });
});
