import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('../../../db', () => ({ db: {} }));
vi.mock('../../../stores/leagueSearchConfigStore', () => ({ useLeagueSearchConfigStore: { getState: () => ({}) } }));
vi.mock('../../../stores/uiStore', () => ({ useUIStore: { subscribe: () => () => {}, getState: () => ({}) } }));
vi.mock('../eventStreamSearch', () => ({ rankEventStreams: async () => [] }));

import {
  LISTINGS_TTL_MS,
  NEAR_KICKOFF_TTL_MS,
  clearTvListingsMemory,
  getEventListings,
  kickoffRefreshDelay,
  listingMaxAge,
} from '../tvListings';
import { streamCacheTtl } from '../gameStreamSearcher';

const GB_HTML = readFileSync(join(__dirname, 'fixtures', 'fotmob-tv-gb-2026-12-26.html'), 'utf-8');
const KICKOFF = Date.parse('2026-12-26T17:30:00Z');
const H = 3_600_000;

describe('listings near kick-off', () => {
  beforeEach(() => clearTvListingsMemory(['gb']));

  it('may be 30 minutes old from 3 hours before kick-off to 2 hours after, six hours otherwise', () => {
    expect(listingMaxAge(KICKOFF, KICKOFF - 4 * H)).toBe(LISTINGS_TTL_MS);
    expect(listingMaxAge(KICKOFF, KICKOFF - 3 * H)).toBe(NEAR_KICKOFF_TTL_MS);
    expect(listingMaxAge(KICKOFF, KICKOFF + H)).toBe(NEAR_KICKOFF_TTL_MS);
    expect(listingMaxAge(KICKOFF, KICKOFF + 3 * H)).toBe(LISTINGS_TTL_MS);
  });

  it('reads the guides again when a listing is 30 minutes old and kick-off is near', async () => {
    let calls = 0;
    // Only FotMob is counted: the second UK guide answers null here and is retried on its own 20-minute timer.
    const fetcher = async (url: string) => {
      if (!url.endsWith('/gb')) return null;
      calls++;
      return GB_HTML;
    };
    const ev = { start: KICKOFF, home: 'Hull City', away: 'Liverpool' };
    const far = KICKOFF - 10 * H;
    await getEventListings(ev, ['gb'], fetcher, far);
    const afterFirst = calls;
    await getEventListings(ev, ['gb'], fetcher, far + 2 * H);
    expect(calls).toBe(afterFirst);
    const near = KICKOFF - H;
    await getEventListings(ev, ['gb'], fetcher, near);
    expect(calls).toBeGreaterThan(afterFirst);
    const again = calls;
    await getEventListings(ev, ['gb'], fetcher, near + 10 * 60_000);
    expect(calls).toBe(again);
    await getEventListings(ev, ['gb'], fetcher, near + 31 * 60_000);
    expect(calls).toBeGreaterThan(again);
  });

  it('schedules the next read at the window start, then every 30 minutes, and stops after the match', () => {
    expect(kickoffRefreshDelay(KICKOFF, KICKOFF - 5 * H)).toBe(2 * H + 1000);
    expect(kickoffRefreshDelay(KICKOFF, KICKOFF - 20 * H)).toBeNull();
    expect(kickoffRefreshDelay(KICKOFF, KICKOFF - H)).toBe(NEAR_KICKOFF_TTL_MS + 1000);
    expect(kickoffRefreshDelay(KICKOFF, KICKOFF + 3 * H)).toBeNull();
    expect(kickoffRefreshDelay(Number.NaN)).toBeNull();
  });

  it('keeps cached stream searches 15 minutes at most around kick-off', () => {
    const listed = [{ stream_id: '1', source_id: 's', name: 'Sky', matchReason: 'TV GB: Sky Sports Main Event' }] as any;
    expect(streamCacheTtl(listed)).toBe(3 * H);
    expect(streamCacheTtl(listed, KICKOFF, KICKOFF - 10 * H)).toBe(3 * H);
    expect(streamCacheTtl(listed, KICKOFF, KICKOFF - H)).toBe(15 * 60_000);
    expect(streamCacheTtl([], KICKOFF, KICKOFF - H)).toBe(15 * 60_000);
  });
});
