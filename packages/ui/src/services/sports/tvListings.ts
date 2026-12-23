// External TV listings from FotMob's public TV guide pages (/tv-guide/<country>).
// The pages embed schema.org SportsEvent JSON-LD with BroadcastEvent.publishedOn[]
// (robots.txt allows these pages; /api/ is never used). Failures return [] silently.

import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { sameTeam } from './teamNames';

export interface ListedMatch {
  start: number; // epoch ms
  home: string;
  away: string;
  broadcasters: string[];
}

export interface CountryListing {
  country: string; // lowercase ISO code (no, se, dk, gb, ...); the URL slug may differ (dk -> da)
  fetchedAt: number;
  matches: ListedMatch[];
}

export interface EventListing {
  country: string;
  broadcasters: string[];
}

export const LISTINGS_TTL_MS = 6 * 60 * 60 * 1000;
export const FETCH_TIMEOUT_MS = 8000;
const FAILURE_TTL_MS = 20 * 60 * 1000;
const KICKOFF_TOLERANCE_MS = 20 * 60 * 1000;
const CACHE_PREFIX = 'sports_tv_listings_v1_';
// FotMob's Danish page is /tv-guide/da (/tv-guide/dk redirects there); the app keeps the country code.
const PAGE_SLUG: Record<string, string> = { dk: 'da' };

/** Parses the JSON-LD blocks of a FotMob TV guide page. Pure. */
export function parseFotmobTvGuide(html: string): ListedMatch[] {
  const out: ListedMatch[] = [];
  const re = /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    let data: unknown;
    try {
      data = JSON.parse(m[1]);
    } catch {
      continue;
    }
    collectEvents(data, out);
  }
  return out;
}

function collectEvents(node: any, out: ListedMatch[]): void {
  if (Array.isArray(node)) {
    for (const n of node) collectEvents(n, out);
    return;
  }
  if (!node || typeof node !== 'object') return;
  if (node['@type'] === 'SportsEvent') {
    const start = Date.parse(node.startDate || node.broadcastEvent?.startDate || '');
    const home = node.homeTeam?.name;
    const away = node.awayTeam?.name;
    const published = node.broadcastEvent?.publishedOn;
    const list = Array.isArray(published) ? published : published ? [published] : [];
    const broadcasters = list.map((p: any) => String(p?.name || '').trim()).filter(Boolean);
    if (Number.isFinite(start) && home && away && broadcasters.length > 0) {
      out.push({ start, home: String(home), away: String(away), broadcasters });
    }
    return;
  }
  for (const v of Object.values(node)) if (v && typeof v === 'object') collectEvents(v, out);
}

/** Finds the listing for an ESPN fixture: kick-off within 20 min and both teams the same (either order). */
export function findListedMatch(
  matches: ListedMatch[],
  event: { start: number; home: string; away: string; homeShort?: string; awayShort?: string }
): ListedMatch | null {
  let best: ListedMatch | null = null;
  let bestDelta = Infinity;
  for (const lm of matches) {
    const delta = Math.abs(lm.start - event.start);
    if (delta > KICKOFF_TOLERANCE_MS) continue;
    const straight = sameTeam(lm.home, event.home, undefined, event.homeShort) && sameTeam(lm.away, event.away, undefined, event.awayShort);
    const swapped = sameTeam(lm.home, event.away, undefined, event.awayShort) && sameTeam(lm.away, event.home, undefined, event.homeShort);
    if ((straight || swapped) && delta < bestDelta) {
      best = lm;
      bestDelta = delta;
    }
  }
  return best;
}

type Fetcher = (url: string) => Promise<string | null>;

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

// FotMob pages send no CORS headers, so the webview fetch only works through the Tauri HTTP plugin.
async function defaultFetcher(url: string): Promise<string | null> {
  const isTauri = typeof window !== 'undefined' && ('__TAURI_INTERNALS__' in window || '__TAURI__' in window);
  try {
    const signal = typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(FETCH_TIMEOUT_MS) : undefined;
    const res = isTauri
      ? await tauriFetch(url, { method: 'GET', headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html' }, signal })
      : await globalThis.fetch(url, { method: 'GET', signal });
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}

const memory = new Map<string, CountryListing>();
const inFlight = new Map<string, Promise<CountryListing>>();

function readStored(country: string): CountryListing | null {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(CACHE_PREFIX + country) : null;
    return raw ? (JSON.parse(raw) as CountryListing) : null;
  } catch {
    return null;
  }
}

function writeStored(listing: CountryListing): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(CACHE_PREFIX + listing.country, JSON.stringify(listing));
  } catch {
    // Storage full or unavailable: the in-memory copy still works.
  }
}

/** One country's listings, cached for six hours (a failed fetch is retried after 20 minutes). */
export async function getCountryListing(country: string, fetcher: Fetcher = defaultFetcher, now = Date.now()): Promise<CountryListing> {
  const code = country.trim().toLowerCase();
  const cached = memory.get(code) || readStored(code);
  if (cached) {
    const ttl = cached.matches.length > 0 ? LISTINGS_TTL_MS : FAILURE_TTL_MS;
    if (now - cached.fetchedAt < ttl) {
      memory.set(code, cached);
      return cached;
    }
  }
  const pending = inFlight.get(code);
  if (pending) return pending;

  const p = (async () => {
    // A slow page counts as a failed fetch, so one country cannot stall the stream search.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), FETCH_TIMEOUT_MS); });
    const page = fetcher(`https://www.fotmob.com/tv-guide/${encodeURIComponent(PAGE_SLUG[code] || code)}`).catch(() => null);
    const html = await Promise.race([page, timeout]).finally(() => clearTimeout(timer));
    let matches: ListedMatch[] = [];
    try {
      matches = html ? parseFotmobTvGuide(html) : [];
    } catch {
      matches = [];
    }
    // Keep a stale good copy rather than replacing it with an empty failure.
    const listing: CountryListing = matches.length === 0 && cached?.matches.length
      ? { ...cached, fetchedAt: now - LISTINGS_TTL_MS + FAILURE_TTL_MS }
      : { country: code, fetchedAt: now, matches };
    memory.set(code, listing);
    writeStored(listing);
    return listing;
  })().finally(() => inFlight.delete(code));
  inFlight.set(code, p);
  return p;
}

/** Broadcasters per country for one fixture, in the given country order. Never throws. */
export async function getEventListings(
  event: { start: number; home: string; away: string; homeShort?: string; awayShort?: string },
  countries: string[],
  fetcher?: Fetcher
): Promise<EventListing[]> {
  // Countries are fetched in parallel; each one fails on its own without touching the others.
  const found = await Promise.all(
    countries.map(async (country): Promise<EventListing | null> => {
      try {
        const listing = await getCountryListing(country, fetcher);
        const match = findListedMatch(listing.matches, event);
        return match ? { country: listing.country, broadcasters: match.broadcasters } : null;
      } catch {
        // Listings are optional: the search falls back to the default table and EPG.
        return null;
      }
    })
  );
  return found.filter((l): l is EventListing => l !== null);
}

// Broadcaster names for a match card, in listing country order (NO, then SE/DK, then GB), each once.
// Empty when nothing is listed, so the card keeps ESPN's.
export function listedBroadcasterNames(listings: EventListing[]): { name: string; country: string }[] {
  const seen = new Set<string>();
  const out: { name: string; country: string }[] = [];
  for (const l of listings) {
    for (const name of l.broadcasters) {
      const key = name.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({ name: name.trim(), country: l.country });
    }
  }
  return out;
}

/** Drops cached listings (memory, plus the stored copies of the given countries). */
export function clearTvListingsMemory(countries: string[] = []): void {
  memory.clear();
  inFlight.clear();
  try {
    for (const c of countries) localStorage.removeItem(CACHE_PREFIX + c.toLowerCase());
  } catch {
    // No storage: nothing stored.
  }
}
