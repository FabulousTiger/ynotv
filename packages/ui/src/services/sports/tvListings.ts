// External TV listings from FotMob's public TV guide pages (/tv-guide/<country>).
// The pages embed schema.org SportsEvent JSON-LD with BroadcastEvent.publishedOn[]
// (robots.txt allows these pages; /api/ is never used). Failures return [] silently.

import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { isStreamingListing, normaliseListingName } from './broadcasters';
import { NOT_A_MATCH } from './clubChannels';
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
  /** Set when a refetch failed and the older good copy is kept: no new try before this time. */
  retryAfter?: number;
  matches: ListedMatch[];
}

export interface EventListing {
  country: string;
  broadcasters: string[];
  /** Names the same guide also gives a different match at the same time: one channel cannot show both. */
  shared?: string[];
}

export const LISTINGS_TTL_MS = 6 * 60 * 60 * 1000;
export const FETCH_TIMEOUT_MS = 8000;
const FAILURE_TTL_MS = 20 * 60 * 1000;
export const NEAR_KICKOFF_TTL_MS = 30 * 60 * 1000;
const NEAR_BEFORE_MS = 3 * 60 * 60 * 1000;
const NEAR_AFTER_MS = 2 * 60 * 60 * 1000;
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

const LFOTV_KEY = 'gb-lfotv';
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

// Last Sunday of a month at 01:00 UTC: where UK summer time starts (March) and ends (October).
function lastSundayUtc(year: number, month: number): number {
  const last = new Date(Date.UTC(year, month + 1, 0, 1));
  return last.getTime() - last.getUTCDay() * 24 * 3_600_000;
}

/** A UK wall-clock time (the site's times) as epoch ms. */
export function londonTimeToMs(year: number, month: number, day: number, hour: number, minute: number): number {
  const utc = Date.UTC(year, month, day, hour, minute);
  const summer = utc - 3_600_000 >= lastSundayUtc(year, 2) && utc - 3_600_000 < lastSundayUtc(year, 9);
  return summer ? utc - 3_600_000 : utc;
}

const decode = (text: string) => text.replace(/&amp;/g, '&').replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').trim();

/** Parses live-footballontv.com's fixture list ("Saturday 26th December 2026", "17:30", "Hull City v Liverpool"). Pure. */
export function parseLiveFootballOnTv(html: string): ListedMatch[] {
  const out: ListedMatch[] = [];
  let date: { y: number; m: number; d: number } | null = null;
  const re = /class="fixture-date">([^<]+)<|<div class="fixture">([\s\S]*?)<\/div><\/div><\/div>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (m[1]) {
      const dm = /(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\s+(\d{4})/i.exec(m[1]);
      const month = dm ? MONTHS.indexOf(dm[2].toLowerCase()) : -1;
      date = dm && month >= 0 ? { y: Number(dm[3]), m: month, d: Number(dm[1]) } : null;
      continue;
    }
    const time = /fixture__time">\s*(\d{1,2}):(\d{2})\s*</.exec(m[2]);
    const teams = /fixture__teams">([^<]*)</.exec(m[2]);
    const sides = teams ? decode(teams[1]).split(/\s+v\s+/) : [];
    const broadcasters = [...m[2].matchAll(/class="channel-pill"[^>]*>([^<]*)</g)].map((c) => decode(c[1])).filter(Boolean);
    if (!date || !time || sides.length !== 2 || !sides[0] || !sides[1] || broadcasters.length === 0) continue;
    out.push({ start: londonTimeToMs(date.y, date.m, date.d, Number(time[1]), Number(time[2])), home: sides[0], away: sides[1], broadcasters });
  }
  return out;
}

/** Listing names of both sources, FotMob's first, each once (case and spacing ignored). */
export function mergeBroadcasterNames(...lists: string[][]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of lists.flat()) {
    const key = name.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(name.trim());
  }
  return out;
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

const OVERLAP_MS = 90 * 60 * 1000;

/** Broadcaster names of a listed match that the guide also gives another match overlapping in time. */
export function sharedBroadcasters(matches: ListedMatch[], match: ListedMatch): string[] {
  // A team plays one match at a time: a row with either team is this match again, spelled differently.
  const others = matches.filter((m) => m !== match && Math.abs(m.start - match.start) < OVERLAP_MS
    && !NOT_A_MATCH.test(`${m.home} ${m.away}`) && ![m.home, m.away].some((t) => sameTeam(t, match.home) || sameTeam(t, match.away)));
  // A stream carries many matches and is no TV channel, so "Sky Sports+" elsewhere leaves "Sky Sports+ HD" alone.
  const taken = new Set(others.flatMap((m) => m.broadcasters.filter((b) => !isStreamingListing(b)).map(normaliseListingName)));
  return match.broadcasters.filter((b) => !isStreamingListing(b) && taken.has(normaliseListingName(b)));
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

function writeStored(key: string, listing: CountryListing): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(listing));
  } catch {
    // Storage full or unavailable: the in-memory copy still works.
  }
}

/** One country's FotMob listings, cached for six hours (a failed fetch is retried after 20 minutes). */
export function getCountryListing(country: string, fetcher: Fetcher = defaultFetcher, now = Date.now(), maxAge = LISTINGS_TTL_MS): Promise<CountryListing> {
  const code = country.trim().toLowerCase();
  return getListing(code, code, `https://www.fotmob.com/tv-guide/${encodeURIComponent(PAGE_SLUG[code] || code)}`, parseFotmobTvGuide, fetcher, now, maxAge);
}

/** live-footballontv.com's UK guide (robots.txt allows everything), cached like a FotMob country. */
export function getLiveFootballOnTvListing(fetcher: Fetcher = defaultFetcher, now = Date.now(), maxAge = LISTINGS_TTL_MS): Promise<CountryListing> {
  return getListing(LFOTV_KEY, 'gb', 'https://www.live-footballontv.com/', parseLiveFootballOnTv, fetcher, now, maxAge);
}

/** How old a listing may be for a fixture: 30 minutes from 3 hours before kick-off to 2 hours after, when channels change. */
export function listingMaxAge(kickoff: number, now = Date.now()): number {
  return now >= kickoff - NEAR_BEFORE_MS && now <= kickoff + NEAR_AFTER_MS ? NEAR_KICKOFF_TTL_MS : LISTINGS_TTL_MS;
}

/** When to read a fixture's listings again: every 30 minutes around kick-off, at the window's start before it, never after. */
export function kickoffRefreshDelay(kickoff: number, now = Date.now()): number | null {
  if (!Number.isFinite(kickoff) || now > kickoff + NEAR_AFTER_MS) return null;
  const untilWindow = kickoff - NEAR_BEFORE_MS - now;
  if (untilWindow > 0) return untilWindow <= 12 * 60 * 60 * 1000 ? untilWindow + 1000 : null;
  return NEAR_KICKOFF_TTL_MS + 1000;
}

async function getListing(
  key: string,
  code: string,
  url: string,
  parse: (html: string) => ListedMatch[],
  fetcher: Fetcher,
  now: number,
  maxAge: number
): Promise<CountryListing> {
  const cached = memory.get(key) || readStored(key);
  if (cached) {
    const ttl = cached.matches.length > 0 ? maxAge : FAILURE_TTL_MS;
    if (now - cached.fetchedAt < ttl || (cached.retryAfter ?? 0) > now) {
      memory.set(key, cached);
      return cached;
    }
  }
  const pending = inFlight.get(key);
  if (pending) return pending;

  const p = (async () => {
    // A slow page counts as a failed fetch, so one country cannot stall the stream search.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), FETCH_TIMEOUT_MS); });
    const page = fetcher(url).catch(() => null);
    const html = await Promise.race([page, timeout]).finally(() => clearTimeout(timer));
    let matches: ListedMatch[] = [];
    try {
      matches = html ? parse(html) : [];
    } catch {
      matches = [];
    }
    // Keep a stale good copy rather than replacing it with an empty failure.
    const listing: CountryListing = matches.length === 0 && cached?.matches.length
      ? { ...cached, retryAfter: now + FAILURE_TTL_MS }
      : { country: code, fetchedAt: now, matches };
    memory.set(key, listing);
    writeStored(key, listing);
    return listing;
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, p);
  return p;
}

/** Broadcasters per country for one fixture, in the given country order. Never throws. */
export async function getEventListings(
  event: { start: number; home: string; away: string; homeShort?: string; awayShort?: string },
  countries: string[],
  fetcher?: Fetcher,
  now = Date.now()
): Promise<EventListing[]> {
  const maxAge = listingMaxAge(event.start, now);
  // Countries are fetched in parallel; each one fails on its own without touching the others.
  const found = await Promise.all(
    countries.map(async (country): Promise<EventListing | null> => {
      try {
        // The UK has a second guide; when the two disagree both channels are kept.
        const [listing, second] = await Promise.all([
          getCountryListing(country, fetcher, now, maxAge),
          country.trim().toLowerCase() === 'gb' ? getLiveFootballOnTvListing(fetcher, now, maxAge).catch(() => null) : null,
        ]);
        const hits = [listing, second].flatMap((l) => {
          const match = l && findListedMatch(l.matches, event);
          return match ? [{ names: match.broadcasters, shared: sharedBroadcasters(l.matches, match) }] : [];
        });
        const names = mergeBroadcasterNames(...hits.map((h) => h.names));
        const shared = mergeBroadcasterNames(...hits.map((h) => h.shared));
        return names.length > 0 ? { country: listing.country, broadcasters: names, ...(shared.length > 0 ? { shared } : {}) } : null;
      } catch {
        // Listings are optional: the search falls back to the default table and EPG.
        return null;
      }
    })
  );
  return found.filter((l): l is EventListing => l !== null);
}

export interface ListedName {
  name: string;
  country: string;
  /** An app or web stream, not a TV channel. */
  streaming?: boolean;
}

// Broadcaster names for a match card, in listing country order (NO, then SE/DK, then GB), each once.
// Empty when nothing is listed, so the card keeps ESPN's.
export function listedBroadcasterNames(listings: EventListing[]): ListedName[] {
  const seen = new Set<string>();
  const out: ListedName[] = [];
  for (const l of listings) {
    for (const name of l.broadcasters) {
      const key = name.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({ name: name.trim(), country: l.country, ...(isStreamingListing(name) ? { streaming: true } : {}) });
    }
  }
  return out;
}

/** Drops cached listings (memory, plus the stored copies of the given countries). */
export function clearTvListingsMemory(countries: string[] = []): void {
  memory.clear();
  inFlight.clear();
  try {
    for (const c of countries) {
      localStorage.removeItem(CACHE_PREFIX + c.toLowerCase());
      if (c.toLowerCase() === 'gb') localStorage.removeItem(CACHE_PREFIX + LFOTV_KEY);
    }
  } catch {
    // No storage: nothing stored.
  }
}
