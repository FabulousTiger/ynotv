// Cache lifetime of game stream searches: short without a TV listing, longer with one,
// and a new search when the kick-off moves.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let ranked: { stream_id: string; name: string; matchReason: string }[] = [];
const rankEventStreams = vi.fn(async () => ranked.map((r) => ({ ...r })));
vi.mock('../eventStreamSearch', () => ({ rankEventStreams: (...a: unknown[]) => (rankEventStreams as any)(...a) }));
vi.mock('../../../db', () => ({
  db: { query: async () => [{ category_id: '1' }], prefs: { get: async () => undefined } },
}));
vi.mock('../../../stores/uiStore', () => ({
  useUIStore: { subscribe: () => () => {}, getState: () => ({ channelSyncing: false }) },
}));
vi.mock('../../../stores/leagueSearchConfigStore', () => ({
  useLeagueSearchConfigStore: { getState: () => ({ ensureLoaded: async () => {}, getConfig: () => null }) },
}));

import { searchGameStreams, clearCachedGameStreams } from '../gameStreamSearcher';

const event = (start: string): any => ({
  id: 'e-ful-bha',
  homeTeam: { id: '1', name: 'Fulham' },
  awayTeam: { id: '2', name: 'Brighton & Hove Albion' },
  league: { id: 'soccer-eng.1', sport: 'soccer', name: 'PL' },
  startTime: new Date(start),
});

beforeEach(() => {
  (globalThis as any).window = { storage: { getSources: async () => ({ data: [{ id: 's1', enabled: true }] }) } };
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse('2026-12-26T10:00:00Z'));
  clearCachedGameStreams();
  rankEventStreams.mockClear();
});
afterEach(() => vi.useRealTimers());

describe('searchGameStreams cache', () => {
  it('searches again after 20 minutes when no TV listing was found', async () => {
    ranked = [{ stream_id: 'a', name: 'NO: V SPORT 1', matchReason: 'Rights NO: Viaplay' }];
    const ev = event('2026-12-26T15:00:00Z');
    await searchGameStreams(['fulham brighton'], 'soccer-eng.1', 15, ev);
    await searchGameStreams(['fulham brighton'], 'soccer-eng.1', 15, ev);
    expect(rankEventStreams).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(21 * 60_000);
    ranked = [{ stream_id: 'b', name: 'NO: V SPORT PREMIER LEAGUE 2', matchReason: 'TV NO: V sport Premier League' }];
    const fresh = await searchGameStreams(['fulham brighton'], 'soccer-eng.1', 15, ev);
    expect(rankEventStreams).toHaveBeenCalledTimes(2);
    expect(fresh[0].stream_id).toBe('b');
  });

  it('keeps a listed result for hours, but not past its expiry', async () => {
    ranked = [{ stream_id: 'b', name: 'NO: V SPORT PREMIER LEAGUE 2', matchReason: 'TV NO: V sport Premier League' }];
    const ev = event('2026-12-26T15:00:00Z');
    await searchGameStreams(['fulham brighton'], 'soccer-eng.1', 15, ev);
    vi.advanceTimersByTime(2 * 60 * 60_000);
    await searchGameStreams(['fulham brighton'], 'soccer-eng.1', 15, ev);
    expect(rankEventStreams).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2 * 60 * 60_000);
    await searchGameStreams(['fulham brighton'], 'soccer-eng.1', 15, ev);
    expect(rankEventStreams).toHaveBeenCalledTimes(2);
  });

  // Review 2026-12-24: a listed result ranked before the football guide answered was kept for 3 hours.
  it('keeps a result ranked without the guide only about a minute', async () => {
    ranked = [{ stream_id: 'b', name: 'NO: V SPORT PREMIER LEAGUE 2', matchReason: 'TV NO: V sport Premier League' }];
    rankEventStreams.mockImplementationOnce((async (...args: any[]) => {
      args[5].report.guideMissed = true;
      return ranked.map((r) => ({ ...r }));
    }) as any);
    const ev = event('2026-12-26T15:00:00Z');
    await searchGameStreams(['fulham brighton'], 'soccer-eng.1', 15, ev);
    await searchGameStreams(['fulham brighton'], 'soccer-eng.1', 15, ev);
    expect(rankEventStreams).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(61_000);
    await searchGameStreams(['fulham brighton'], 'soccer-eng.1', 15, ev);
    expect(rankEventStreams).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(2 * 60_000);
    await searchGameStreams(['fulham brighton'], 'soccer-eng.1', 15, ev);
    expect(rankEventStreams).toHaveBeenCalledTimes(2);
  });

  it('searches again when the kick-off moves', async () => {
    ranked = [{ stream_id: 'b', name: 'NO: V SPORT PREMIER LEAGUE 2', matchReason: 'TV NO: V sport Premier League' }];
    await searchGameStreams(['fulham brighton'], 'soccer-eng.1', 15, event('2026-12-26T15:00:00Z'));
    await searchGameStreams(['fulham brighton'], 'soccer-eng.1', 15, event('2026-12-27T17:30:00Z'));
    expect(rankEventStreams).toHaveBeenCalledTimes(2);
  });
});
