import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  FETCH_TIMEOUT_MS,
  clearTvListingsMemory,
  findListedMatch,
  getEventListings,
  getLiveFootballOnTvListing,
  londonTimeToMs,
  mergeBroadcasterNames,
  parseFotmobTvGuide,
  parseLiveFootballOnTv,
} from '../tvListings';

// https://www.live-footballontv.com/ saved 2026-12-24 (robots.txt: "Disallow:" for all), trimmed to 24-27 Dec.
const FIX = join(__dirname, 'fixtures');
const LFOTV_HTML = readFileSync(join(FIX, 'lfotv-2026-12-24.html'), 'utf-8');
const GB_HTML = readFileSync(join(FIX, 'fotmob-tv-gb-2026-12-26.html'), 'utf-8');
const LFOTV = parseLiveFootballOnTv(LFOTV_HTML);

const isLfotv = (url: string) => url.startsWith('https://www.live-footballontv.com');

describe('live-footballontv.com parser', () => {
  it('reads every fixture with a channel, with UK times and both teams', () => {
    expect(LFOTV.length).toBeGreaterThan(60);
    const hull = LFOTV.find((m) => m.home === 'Hull City' && m.away === 'Liverpool');
    expect(hull).toEqual({
      start: Date.parse('2026-12-26T17:30:00Z'),
      home: 'Hull City',
      away: 'Liverpool',
      broadcasters: ['Sky Sports Main Event', 'Sky Sports Premier League', 'Sky Sports Ultra HDR'],
    });
    for (const m of LFOTV) {
      expect(Number.isFinite(m.start)).toBe(true);
      expect(m.broadcasters.length).toBeGreaterThan(0);
    }
  });

  it('turns UK wall-clock times into UTC, with summer time from the last Sunday of March to that of October', () => {
    expect(londonTimeToMs(2026, 11, 26, 17, 30)).toBe(Date.parse('2026-12-26T17:30:00Z'));
    expect(londonTimeToMs(2026, 6, 4, 15, 0)).toBe(Date.parse('2026-07-04T14:00:00Z'));
    expect(londonTimeToMs(2026, 2, 29, 0, 30)).toBe(Date.parse('2026-03-29T00:30:00Z'));
    expect(londonTimeToMs(2026, 2, 29, 3, 0)).toBe(Date.parse('2026-03-29T02:00:00Z'));
    expect(londonTimeToMs(2026, 9, 25, 3, 0)).toBe(Date.parse('2026-10-25T03:00:00Z'));
  });

  it('skips fixtures without a time, teams or channel', () => {
    const html = '<div class="fixture-date">Saturday 26th December 2026</div>'
      + '<div class="fixture"><div class="fixture__time">TBC</div><div class="fixture__teams">A v B</div><div class="fixture__channel"><div class="span3 channels"><span class="channel-pill">X</span></div></div></div>'
      + '<div class="fixture"><div class="fixture__time">15:00</div><div class="fixture__teams">A v B</div><div class="fixture__channel"><div class="span3 channels"></div></div></div>'
      + '<div class="fixture"><div class="fixture__time">15:00</div><div class="fixture__teams">Brighton &amp; Hove Albion v B</div><div class="fixture__channel"><div class="span3 channels"><span class="channel-pill">Sky Sports+</span></div></div></div>';
    expect(parseLiveFootballOnTv(html)).toEqual([
      { start: Date.parse('2026-12-26T15:00:00Z'), home: 'Brighton & Hove Albion', away: 'B', broadcasters: ['Sky Sports+'] },
    ]);
  });
});

describe('UK listings from both guides', () => {
  beforeEach(() => clearTvListingsMemory(['gb', 'no']));

  it('keeps both sources\' channels when they disagree, FotMob first, each name once', () => {
    expect(mergeBroadcasterNames(['Sky Sports Main Event', 'Sky Sports+'], ['sky sports main event', 'Sky Sports Cricket']))
      .toEqual(['Sky Sports Main Event', 'Sky Sports+', 'Sky Sports Cricket']);
    const ev = { start: Date.parse('2026-12-26T17:30:00Z'), home: 'Hull City', away: 'Liverpool' };
    const fotmob = findListedMatch(parseFotmobTvGuide(GB_HTML), ev)?.broadcasters ?? [];
    return getEventListings(ev, ['gb'], async (url) => (isLfotv(url) ? LFOTV_HTML : url.endsWith('/gb') ? GB_HTML : null)).then((out) => {
      expect(out).toHaveLength(1);
      expect(out[0].country).toBe('gb');
      expect(out[0].broadcasters).toEqual(mergeBroadcasterNames(fotmob, ['Sky Sports Main Event', 'Sky Sports Premier League', 'Sky Sports Ultra HDR']));
      expect(out[0].broadcasters).toContain('Sky Sports Ultra HDR');
    });
  });

  it('lists a UK match FotMob does not have, and reads the second guide only for the UK', async () => {
    const urls: string[] = [];
    const ev = { start: Date.parse('2026-12-26T17:30:00Z'), home: 'Hull City', away: 'Liverpool' };
    const out = await getEventListings(ev, ['no', 'gb'], async (url) => {
      urls.push(url);
      return isLfotv(url) ? LFOTV_HTML : null;
    });
    expect(out).toEqual([{ country: 'gb', broadcasters: ['Sky Sports Main Event', 'Sky Sports Premier League', 'Sky Sports Ultra HDR'] }]);
    expect(urls.filter(isLfotv)).toHaveLength(1);
  });

  it('stays silent when the second guide fails, and caches it', async () => {
    const ev = { start: Date.parse('2026-12-26T17:30:00Z'), home: 'Hull City', away: 'Liverpool' };
    let calls = 0;
    const failing = async (url: string) => {
      if (isLfotv(url)) {
        calls++;
        throw new Error('offline');
      }
      return GB_HTML;
    };
    const out = await getEventListings(ev, ['gb'], failing);
    expect(out.map((l) => l.country)).toEqual(['gb']);
    await getEventListings(ev, ['gb'], failing);
    expect(calls).toBe(1);
    let okCalls = 0;
    const t0 = Date.parse('2026-12-24T10:00:00Z');
    clearTvListingsMemory(['gb']);
    await getLiveFootballOnTvListing(async () => { okCalls++; return LFOTV_HTML; }, t0);
    await getLiveFootballOnTvListing(async () => { okCalls++; return LFOTV_HTML; }, t0 + 60_000);
    expect(okCalls).toBe(1);
  });

  it('gives up on a slow second guide after the fetch timeout', async () => {
    vi.useFakeTimers();
    try {
      const ev = { start: Date.parse('2026-12-26T17:30:00Z'), home: 'Hull City', away: 'Liverpool' };
      const pending = getEventListings(ev, ['gb'], (url) => (isLfotv(url) ? new Promise<string | null>(() => {}) : Promise.resolve(GB_HTML)));
      await vi.advanceTimersByTimeAsync(FETCH_TIMEOUT_MS + 10);
      const out = await pending;
      expect(out.map((l) => l.country)).toEqual(['gb']);
    } finally {
      vi.useRealTimers();
    }
  });
});
