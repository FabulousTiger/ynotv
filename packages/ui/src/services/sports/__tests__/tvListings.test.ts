import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  parseFotmobTvGuide,
  findListedMatch,
  getCountryListing,
  getEventListings,
  clearTvListingsMemory,
  LISTINGS_TTL_MS,
  FETCH_TIMEOUT_MS,
  listedBroadcasterNames,
} from '../tvListings';

// Real pages saved 2026-12-23 from https://www.fotmob.com/tv-guide/{no,se,da,gb}, trimmed to 26-27 Dec.
const FIX = join(__dirname, 'fixtures');
const NO_HTML = readFileSync(join(FIX, 'fotmob-tv-no-2026-12-26.html'), 'utf-8');
const GB_HTML = readFileSync(join(FIX, 'fotmob-tv-gb-2026-12-26.html'), 'utf-8');
const SE_HTML = readFileSync(join(FIX, 'fotmob-tv-se-2026-12-26.html'), 'utf-8');
const DK_HTML = readFileSync(join(FIX, 'fotmob-tv-dk-2026-12-26.html'), 'utf-8');
const ESPN = JSON.parse(readFileSync(join(FIX, 'espn-eng.1-2026-12-26.json'), 'utf-8'));

function espnFixtures() {
  return ESPN.events.map((e: any) => {
    const c = e.competitions[0].competitors;
    const home = c.find((x: any) => x.homeAway === 'home').team;
    const away = c.find((x: any) => x.homeAway === 'away').team;
    return { id: e.id, start: Date.parse(e.date), home: home.displayName, away: away.displayName };
  });
}

describe('parseFotmobTvGuide', () => {
  it('reads every SportsEvent with broadcasters from the real NO page', () => {
    const matches = parseFotmobTvGuide(NO_HTML);
    expect(matches.length).toBeGreaterThan(30);
    const villa = matches.find((m) => m.home === 'Aston Villa');
    expect(villa).toMatchObject({ away: 'Leeds United', start: Date.parse('2026-12-26T12:30:00Z') });
    expect(villa?.broadcasters).toEqual(['Viaplay NO', 'V sport Premier League NO']);
  });

  it('returns [] for pages without JSON-LD or with broken JSON', () => {
    expect(parseFotmobTvGuide('<html></html>')).toEqual([]);
    expect(parseFotmobTvGuide('<script type="application/ld+json">{oops</script>')).toEqual([]);
  });
});

describe('findListedMatch on the 26 Dec Premier League round', () => {
  const no = parseFotmobTvGuide(NO_HTML);
  const gb = parseFotmobTvGuide(GB_HTML);

  it('finds a Norwegian listing for all seven ESPN fixtures', () => {
    const byId: Record<string, string[]> = {};
    for (const f of espnFixtures()) byId[`${f.home} v ${f.away}`] = findListedMatch(no, f)?.broadcasters ?? [];
    expect(byId).toEqual({
      'Aston Villa v Leeds United': ['Viaplay NO', 'V sport Premier League NO'],
      'Everton v Sunderland': ['Viaplay NO', 'V sport Premier League 1 NO'],
      'Fulham v Brighton & Hove Albion': ['Viaplay NO', 'V sport Premier League 2 NO'],
      'Ipswich Town v Brentford': ['Viaplay NO', 'V sport Premier League 3 NO'],
      'Tottenham Hotspur v AFC Bournemouth': ['Viaplay NO', 'V sport Premier League NO'],
      'Hull City v Liverpool': ['Viaplay NO', 'V sport Premier League NO'],
      'Newcastle United v Manchester City': ['Viaplay NO', 'V sport Premier League NO'],
    });
  });

  it('has no UK listing for the 15:00 blackout games but does for the televised ones', () => {
    const f = espnFixtures();
    expect(findListedMatch(gb, f.find((x: any) => x.home === 'Everton'))).toBeNull();
    expect(findListedMatch(gb, f.find((x: any) => x.home === 'Hull City'))?.broadcasters).toContain('Sky Sports Main Event');
    expect(findListedMatch(gb, f.find((x: any) => x.home === 'Aston Villa'))?.broadcasters).toContain('TNT Sports 1');
  });

  it('matches swapped home/away and short names, rejects wrong kick-off or teams', () => {
    const start = Date.parse('2026-12-26T17:30:00Z');
    expect(findListedMatch(no, { start, home: 'Liverpool', away: 'Hull' })).not.toBeNull();
    expect(findListedMatch(no, { start: start + 3 * 3600_000, home: 'Hull City', away: 'Liverpool' })).toBeNull();
    expect(findListedMatch(no, { start, home: 'Hull City', away: 'Everton' })).toBeNull();
  });
});

describe('getCountryListing cache and failure handling', () => {
  beforeEach(() => clearTvListingsMemory(['no', 'se', 'dk', 'gb', 'xx']));

  it('fetches once, then serves from cache inside the TTL', async () => {
    let calls = 0;
    const fetcher = async (url: string) => {
      calls++;
      expect(url).toBe('https://www.fotmob.com/tv-guide/no');
      return NO_HTML;
    };
    const t0 = Date.parse('2026-12-23T12:00:00Z');
    const a = await getCountryListing('NO', fetcher, t0);
    const b = await getCountryListing('no', fetcher, t0 + LISTINGS_TTL_MS - 1);
    expect(calls).toBe(1);
    expect(b).toBe(a);
    await getCountryListing('no', fetcher, t0 + LISTINGS_TTL_MS + 1);
    expect(calls).toBe(2);
  });

  it('fails silently: network error gives no listings, a stale good copy is kept', async () => {
    const t0 = Date.parse('2026-12-23T12:00:00Z');
    const dead = async () => null;
    expect((await getCountryListing('gb', dead, t0)).matches).toEqual([]);

    await getCountryListing('no', async () => NO_HTML, t0);
    const stale = await getCountryListing('no', async () => { throw new Error('offline'); }, t0 + LISTINGS_TTL_MS + 1);
    expect(stale.matches.length).toBeGreaterThan(0);
    // The stale copy is retried again after the short failure TTL, not after six hours.
    let calls = 0;
    await getCountryListing('no', async () => { calls++; return null; }, t0 + LISTINGS_TTL_MS + 2);
    expect(calls).toBe(0);
    await getCountryListing('no', async () => { calls++; return null; }, t0 + LISTINGS_TTL_MS + 21 * 60_000);
    expect(calls).toBe(1);
  });

  it('getEventListings returns NO first, then GB, and never throws', async () => {
    const fetcher = async (url: string) => (url.endsWith('/no') ? NO_HTML : url.endsWith('/gb') ? GB_HTML : null);
    const ev = { start: Date.parse('2026-12-26T17:30:00Z'), home: 'Hull City', away: 'Liverpool' };
    const out = await getEventListings(ev, ['no', 'gb', 'xx'], fetcher);
    expect(out.map((l) => l.country)).toEqual(['no', 'gb']);
    const boom = await getEventListings(ev, ['no'], async () => { throw new Error('x'); });
    expect(Array.isArray(boom)).toBe(true);
  });

  it('reads Denmark from /tv-guide/da and keeps the order NO, SE, DK, GB', async () => {
    const urls: string[] = [];
    const pages: Record<string, string> = { no: NO_HTML, se: SE_HTML, da: DK_HTML, gb: GB_HTML };
    const fetcher = async (url: string) => {
      urls.push(url);
      return pages[url.split('/').pop()!] ?? null;
    };
    const ev = { start: Date.parse('2026-12-26T17:30:00Z'), home: 'Hull City', away: 'Liverpool' };
    const out = await getEventListings(ev, ['no', 'se', 'dk', 'gb'], fetcher);
    expect(urls).toContain('https://www.fotmob.com/tv-guide/da');
    expect(urls).not.toContain('https://www.fotmob.com/tv-guide/dk');
    expect(out.map((l) => l.country)).toEqual(['no', 'se', 'dk', 'gb']);
  });

  it('a failing country is skipped silently and the others still answer', async () => {
    const fetcher = async (url: string) => {
      if (url.endsWith('/se')) throw new Error('offline');
      if (url.endsWith('/da')) return '<html>not a guide</html>';
      return url.endsWith('/no') ? NO_HTML : url.endsWith('/gb') ? GB_HTML : null;
    };
    const ev = { start: Date.parse('2026-12-26T17:30:00Z'), home: 'Hull City', away: 'Liverpool' };
    const out = await getEventListings(ev, ['no', 'se', 'dk', 'gb'], fetcher);
    expect(out.map((l) => l.country)).toEqual(['no', 'gb']);
  });

  it('gives up on a page that does not answer within the fetch timeout', async () => {
    vi.useFakeTimers();
    try {
      const fetcher = (url: string) => (url.endsWith('/se') ? new Promise<string | null>(() => {}) : Promise.resolve(url.endsWith('/no') ? NO_HTML : null));
      const ev = { start: Date.parse('2026-12-26T17:30:00Z'), home: 'Hull City', away: 'Liverpool' };
      const pending = getEventListings(ev, ['no', 'se'], fetcher);
      await vi.advanceTimersByTimeAsync(FETCH_TIMEOUT_MS);
      const out = await pending;
      expect(out.map((l) => l.country)).toEqual(['no']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Swedish and Danish TV guide pages', () => {
  const se = parseFotmobTvGuide(SE_HTML);
  const dk = parseFotmobTvGuide(DK_HTML);

  it('lists every 26 Dec Premier League fixture with Swedish and Danish broadcasters', () => {
    const seen: Record<string, [string[], string[]]> = {};
    for (const f of espnFixtures()) seen[f.home] = [findListedMatch(se, f)?.broadcasters ?? [], findListedMatch(dk, f)?.broadcasters ?? []];
    expect(seen['Aston Villa']).toEqual([['Prime Video (SE)'], ['Prime Video (DK)']]);
    expect(seen['Hull City']).toEqual([['V Sport Premium', 'V Ultra HD', 'Viaplay SE'], ['TV3 Max', 'Viasat Ultra HD', 'Viaplay DK']]);
    expect(Object.values(seen).every(([s, d]) => s.length > 0 && d.length > 0)).toBe(true);
  });
});

describe('match card broadcasters', () => {
  it('puts the Norwegian listed broadcasters first, then Swedish, Danish and UK ones, each once', async () => {
    clearTvListingsMemory(['no', 'se', 'dk', 'gb']);
    const pages: Record<string, string> = { no: NO_HTML, se: SE_HTML, da: DK_HTML, gb: GB_HTML };
    const fetcher = async (url: string) => pages[url.split('/').pop()!] ?? null;
    const ev = { start: Date.parse('2026-12-26T17:30:00Z'), home: 'Hull City', away: 'Liverpool' };
    const names = listedBroadcasterNames(await getEventListings(ev, ['no', 'se', 'dk', 'gb'], fetcher));
    expect(names[0].country).toBe('no');
    expect(names.map((n) => n.country)).toEqual([...names.map((n) => n.country)].sort((a, b) => ['no', 'se', 'dk', 'gb'].indexOf(a) - ['no', 'se', 'dk', 'gb'].indexOf(b)));
    expect(names.map((n) => n.name)).toContain('Viaplay SE');
    expect(new Set(names.map((n) => n.name.toLowerCase())).size).toBe(names.length);
    expect(listedBroadcasterNames([])).toEqual([]);
  });
});
