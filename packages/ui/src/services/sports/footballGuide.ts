// Football guide: names the match on main sports channels whose provider EPG is missing or generic,
// from public guide endpoints (Virgin Media UK, Allente NO/SE/DK). Sources fail silently and alone.
// Sources, permissions and live rules: docs/football-guide.md.

import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { foldName, teamAliases, textMentionsTeam } from './teamNames';
import { parseChannelLabel } from './channelLabels';

export type GuideSource = 'virgin' | 'allente-no' | 'allente-se' | 'allente-dk';

export interface GuideChannelDef {
  source: GuideSource;
  /** Channel id inside the source's data. */
  siteId: string;
  country: 'gb' | 'no' | 'se' | 'dk';
  /** Guide ids (iptv-org style) the channel goes by; compared with normaliseGuideId. */
  guideIds: string[];
  /** Folded base names (as parseChannelLabel gives them) for channels without a usable guide id. */
  names: string[];
}

export interface GuideProgramme {
  siteId: string;
  title: string;
  start: number; // epoch ms
  stop: number;
  /** Source's own live marker when it has one (Virgin: isLive). */
  sourceLive?: boolean;
}

export interface GuideFixture {
  start: number; // kick-off, epoch ms
  home: string;
  away: string;
  homeShort?: string;
  awayShort?: string;
}

export interface OwnerChannel {
  stream_id: string;
  name: string;
  epg_channel_id?: string | null;
  categoryName?: string;
}

export interface GuideMatch {
  stream_id: string;
  channelName: string;
  /** Normalised guide id of the matched guide channel ("skysportsmainevent.uk"). */
  guideId: string;
  matchedBy: 'guide-id' | 'name';
  title: string;
  start: number;
  stop: number;
  source: GuideSource;
  live: boolean;
}

const C = (source: GuideSource, siteId: string, country: GuideChannelDef['country'], guideIds: string[], names: string[]): GuideChannelDef =>
  ({ source, siteId, country, guideIds, names });

// Site ids come from iptv-org/epg channel lists (virgintvgo.virginmedia.com, allente.*) and the live data.
export const GUIDE_CHANNELS: GuideChannelDef[] = [
  C('virgin', '1520', 'gb', ['SkySportsMainEvent.uk'], ['sky sports main event']),
  C('virgin', '1787', 'gb', ['SkySportsPremierLeague.uk'], ['sky sports premier league', 'sky sports pl']),
  C('virgin', '1924', 'gb', ['SkySportsFootball.uk'], ['sky sports football']),
  C('virgin', '1890', 'gb', ['SkySportsMix.uk'], ['sky sports mix']),
  C('virgin', '1922', 'gb', ['SkySportsPlus.uk', 'SkySportsArena.uk'], ['sky sports plus', 'sky sports arena']),
  C('virgin', '1769', 'gb', ['SkySportsAction.uk', 'SkySportsNFL.uk'], ['sky sports action', 'sky sports nfl']),
  C('virgin', '1521', 'gb', ['SkySportsCricket.uk'], ['sky sports cricket']),
  C('virgin', '1770', 'gb', ['SkySportsGolf.uk'], ['sky sports golf']),
  C('virgin', '1771', 'gb', ['SkySportsF1.uk'], ['sky sports f1']),
  C('virgin', '1744', 'gb', ['TNTSports1.uk'], ['tnt sports 1']),
  C('virgin', '1745', 'gb', ['TNTSports2.uk'], ['tnt sports 2']),
  C('virgin', '1837', 'gb', ['TNTSports3.uk'], ['tnt sports 3']),
  C('virgin', '1405', 'gb', ['TNTSports4.uk'], ['tnt sports 4']),
  C('virgin', '1761', 'gb', ['PremierSports1.uk', 'PremierSports1.ie'], ['premier sports 1']),
  C('virgin', '1961', 'gb', ['PremierSports2.uk', 'PremierSports2.ie'], ['premier sports 2']),

  C('allente-no', '10106', 'no', ['VsportPremierLeague.no'], ['v sport premier league', 'v sport pl']),
  C('allente-no', '10107', 'no', ['VsportPremierLeague1.no'], ['v sport premier league 1', 'v sport pl 1']),
  C('allente-no', '10108', 'no', ['VsportPremierLeague2.no'], ['v sport premier league 2', 'v sport pl 2']),
  C('allente-no', '10109', 'no', ['VsportPremierLeague3.no'], ['v sport premier league 3', 'v sport pl 3']),
  C('allente-no', '10110', 'no', ['VsportPremierLeague4.no'], ['v sport premier league 4', 'v sport pl 4']),
  C('allente-no', '50047', 'no', ['Vsport1.no'], ['v sport 1']),
  C('allente-no', '50080', 'no', ['Vsport2.no'], ['v sport 2']),
  C('allente-no', '50081', 'no', ['Vsport3.no'], ['v sport 3']),
  C('allente-no', '50046', 'no', ['VsportPlus.no'], ['v sport plus']),
  C('allente-no', '50105', 'no', ['VsportUltraHD.no', 'VsportUltra.no'], ['v sport ultra']),
  C('allente-no', '50125', 'no', ['VsportLive1.no'], ['v sport live 1']),
  C('allente-no', '50126', 'no', ['VsportLive2.no'], ['v sport live 2']),
  C('allente-no', '50127', 'no', ['VsportLive3.no'], ['v sport live 3']),
  C('allente-no', '50128', 'no', ['VsportLive4.no'], ['v sport live 4']),
  C('allente-no', '50129', 'no', ['VsportLive5.no'], ['v sport live 5']),
  C('allente-no', '10099', 'no', ['TV2Sport1.no'], ['tv 2 sport 1', 'tv2 sport 1']),
  C('allente-no', '10021', 'no', ['TV2Sport2.no'], ['tv 2 sport 2', 'tv2 sport 2']),
  C('allente-no', '10029', 'no', ['TV2SportPremium.no', 'TV2SportPremium1.no'], ['tv 2 sport premium', 'tv 2 sport premium 1']),
  C('allente-no', '10030', 'no', ['TV2SportPremium2.no'], ['tv 2 sport premium 2', 'tv2 sport premium 2']),
  C('allente-no', '10022', 'no', ['EurosportNorge.no'], ['eurosport norge']),
  C('allente-no', '50045', 'no', ['TV3Plus.no'], ['tv3 plus']),
  // "Eurosport 1" exists in every country, so only the guide id maps it.
  C('allente-no', '10091', 'no', ['Eurosport1.no'], []),

  C('allente-se', '50056', 'se', ['VsportFotboll.se', 'VsportFootball.se', 'ViasatFotboll.se'], ['v sport fotboll', 'v sport football', 'v fotboll']),
  C('allente-se', '50079', 'se', ['Vsport1.se'], ['v sport 1']),
  C('allente-se', '50078', 'se', ['VsportPremium.se'], ['v sport premium']),
  C('allente-se', '20092', 'se', ['VsportExtra.se'], ['v sport extra']),
  C('allente-se', '50105', 'se', ['VsportUltraHD.se', 'ViasatSportUltra.se'], ['v sport ultra']),
  C('allente-se', '50125', 'se', ['VsportLive1.se'], ['v sport live 1']),
  C('allente-se', '50126', 'se', ['VsportLive2.se'], ['v sport live 2']),
  C('allente-se', '50127', 'se', ['VsportLive3.se'], ['v sport live 3']),
  C('allente-se', '50128', 'se', ['VsportLive4.se'], ['v sport live 4']),
  C('allente-se', '50129', 'se', ['VsportLive5.se'], ['v sport live 5']),
  C('allente-se', '50060', 'se', ['TV4Fotboll.se'], ['tv4 fotboll']),
  C('allente-se', '20147', 'se', ['ViaplaySport.se'], ['viaplay sport']),
  C('allente-se', '20083', 'se', ['TV4Sportkanalen.se'], ['tv4 sportkanalen', 'tv4 sport']),
  C('allente-se', '50061', 'se', ['TV4SportLive1.se'], ['tv4 sport live 1']),
  C('allente-se', '50062', 'se', ['TV4SportLive2.se'], ['tv4 sport live 2']),
  C('allente-se', '50063', 'se', ['TV4SportLive3.se'], ['tv4 sport live 3']),
  C('allente-se', '50064', 'se', ['TV4SportLive4.se'], ['tv4 sport live 4']),

  C('allente-dk', '30011', 'dk', ['TV2Sport.dk'], ['tv 2 sport', 'tv2 sport']),
  C('allente-dk', '30051', 'dk', ['TV2SportX.dk'], ['tv 2 sport x', 'tv2 sport x']),
  C('allente-dk', '30027', 'dk', ['TV3Sport.dk'], ['tv3 sport']),
  C('allente-dk', '30032', 'dk', ['TV3Plus.dk'], ['tv3 plus']),
  C('allente-dk', '30050', 'dk', ['TV3Max.dk'], ['tv3 max']),
  C('allente-dk', '30056', 'dk', ['See.dk'], ['see']),
  C('allente-dk', '30057', 'dk', ['ViaplaySportNews.dk'], ['viaplay sport news']),
  C('allente-dk', '50105', 'dk', ['VsportUltraHD.dk'], ['v sport ultra']),
  C('allente-dk', '50125', 'dk', ['VsportLive1.dk'], ['v sport live 1']),
  C('allente-dk', '50126', 'dk', ['VsportLive2.dk'], ['v sport live 2']),
  C('allente-dk', '50127', 'dk', ['VsportLive3.dk'], ['v sport live 3']),
  C('allente-dk', '50128', 'dk', ['VsportLive4.dk'], ['v sport live 4']),
  C('allente-dk', '50129', 'dk', ['VsportLive5.dk'], ['v sport live 5']),
  C('allente-dk', '30026', 'dk', ['SportLive.dk'], ['sport live']),
];

export const GUIDE_TTL_MS = 6 * 60 * 60 * 1000;
const FAILURE_TTL_MS = 20 * 60 * 1000;
export const GUIDE_FETCH_TIMEOUT_MS = 12000;
const CACHE_PREFIX = 'sports_football_guide_v1_';
const HOUR = 60 * 60 * 1000;
// Programmes kept for a fixture: from a pre-match block to a same-evening replay.
const WINDOW_BEFORE_MS = 3 * HOUR;
const WINDOW_AFTER_MS = 12 * HOUR;
// A live airing is on air at kick-off (allowing a late start) and runs well into the match.
const LIVE_LATEST_START_MS = 15 * 60 * 1000;
const LIVE_MIN_AFTER_KICKOFF_MS = 45 * 60 * 1000;

/** "SkySportsMainEvent.uk@HD" -> "skysportmainevent.uk"; also folds "TNTSport1.uk" and "...PremiereLeague". */
export function normaliseGuideId(id: string | null | undefined): string {
  if (!id) return '';
  const [head] = id.trim().toLowerCase().split('@');
  const m = /^(.*?)(?:u?hd)?(\.[a-z]{2})?$/.exec(head.replace(/[^a-z0-9.]/g, ''));
  if (!m) return '';
  const body = m[1].replace(/sports/g, 'sport').replace(/premiere/g, 'premier');
  return body ? body + (m[2] || '') : '';
}

function normaliseBase(base: string): string {
  return base.replace(/\bsports\b/g, 'sport').replace(/\bpremiere\b/g, 'premier').replace(/\btv 2\b/g, 'tv2').trim();
}

const BY_GUIDE_ID = new Map<string, GuideChannelDef>();
for (const d of GUIDE_CHANNELS) for (const g of d.guideIds) BY_GUIDE_ID.set(normaliseGuideId(g), d);
const BY_NAME = new Map<string, GuideChannelDef[]>();
for (const d of GUIDE_CHANNELS) {
  for (const n of d.names) {
    const key = normaliseBase(n);
    const defs = BY_NAME.get(key) || [];
    if (!defs.includes(d)) BY_NAME.set(key, [...defs, d]); // "tv 2" and "tv2" spellings fold together
  }
}

/** Match a configured channel to the guide, by guide id first, then by name and country. */
export function guideChannelFor(ch: OwnerChannel): { def: GuideChannelDef; by: 'guide-id' | 'name' } | null {
  const byId = BY_GUIDE_ID.get(normaliseGuideId(ch.epg_channel_id));
  const byName = guideChannelByName(ch);
  // A name naming another guide channel than the id wins ("TV2 SPORT PREMIUM" with id tv2sport1.no).
  if (byName && byName !== byId) return { def: byName, by: 'name' };
  return byId ? { def: byId, by: 'guide-id' } : null;
}

function guideChannelByName(ch: OwnerChannel): GuideChannelDef | null {
  const label = parseChannelLabel(ch.name, ch.categoryName, ch.epg_channel_id);
  if (label.kind !== 'live' && label.kind !== 'event') return null;
  // An everyday word is the Danish station only with a Danish label.
  if (label.base === 'see' && label.regions.length === 0) return null;
  const defs = BY_NAME.get(normaliseBase(label.base)) || [];
  // The name has to agree on the country; a name without one only counts when it is unique
  // and the guide id (if any) is not from another country ("PL: EUROSPORT 1", eurosport1.pl).
  const tld = /\.([a-z]{2})$/i.exec(ch.epg_channel_id || '')?.[1].toLowerCase();
  const tldCountry = tld === 'uk' ? 'gb' : tld;
  const fit = defs.filter((d) => label.regions.length > 0
    ? label.regions[0] === d.country
    : !tldCountry || tldCountry === d.country);
  // One feed sold in several countries (V Sport Ultra) has one site id, so any of its entries will do.
  return fit.length > 0 && fit.every((d) => d.siteId === fit[0].siteId) ? fit[0] : null;
}

// Programmes that name the teams but are not the match itself (folded words).
const NOT_LIVE = /\b(highlights?|hoydepunkter|hojdpunkter|hoejdepunkter|hojdepunkter|repris|reprise|replay|rerun|re run|classics?|rewind|kampoppsummering|sammendrag|sammandrag|studio|preview|review|reaction|magasin|magazine|build up|goalshow|catch up|recap)\b/;

/** True when the programme names both teams of the fixture (either order, title or episode name). */
export function programmeNamesFixture(title: string, fx: GuideFixture): boolean {
  const text = foldName(title);
  return textMentionsTeam(text, teamAliases(fx.home, fx.homeShort)) !== null
    && textMentionsTeam(text, teamAliases(fx.away, fx.awayShort)) !== null;
}

/** Live airing: on air at kick-off, not a replay/highlights/studio show, and live by the source's own flag when it has one. */
export function isLiveAiring(p: GuideProgramme, kickoff: number): boolean {
  if (p.sourceLive === false) return false;
  if (/\(r\)|\brepeat\b/i.test(p.title)) return false;
  if (NOT_LIVE.test(foldName(p.title))) return false;
  return p.start <= kickoff + LIVE_LATEST_START_MS && p.stop >= kickoff + LIVE_MIN_AFTER_KICKOFF_MS && p.start >= kickoff - WINDOW_BEFORE_MS;
}

const SITE_IDS: Record<GuideSource, Set<string>> = {
  virgin: new Set(), 'allente-no': new Set(), 'allente-se': new Set(), 'allente-dk': new Set(),
};
for (const d of GUIDE_CHANNELS) SITE_IDS[d.source].add(d.siteId);

/** Virgin Media EPG segment (6 hours, all channels) -> programmes of the guide channels. Pure. */
export function parseVirginSegment(json: string): GuideProgramme[] {
  const data = JSON.parse(json);
  const out: GuideProgramme[] = [];
  for (const entry of Array.isArray(data?.entries) ? data.entries : []) {
    const siteId = String(entry?.channelId ?? '');
    if (!SITE_IDS.virgin.has(siteId) || !Array.isArray(entry.events)) continue;
    for (const e of entry.events) {
      const start = Number(e?.startTime) * 1000;
      const stop = Number(e?.endTime) * 1000;
      if (!Number.isFinite(start) || !Number.isFinite(stop) || !e?.title) continue;
      // "Live: Saturday Night Football" + seriesName "Hull City v Liverpool".
      const title = e.seriesName ? `${e.title}: ${e.seriesName}` : String(e.title);
      out.push({ siteId, title, start, stop, sourceLive: e.isLive === true });
    }
  }
  return out;
}

/** Allente EPG day (all channels) -> programmes of the guide channels. Pure. */
export function parseAllenteDay(json: string, source: GuideSource): GuideProgramme[] {
  const data = JSON.parse(json);
  const ids = SITE_IDS[source];
  const out: GuideProgramme[] = [];
  for (const ch of Array.isArray(data?.channels) ? data.channels : []) {
    const siteId = String(ch?.id ?? '');
    if (!ids.has(siteId) || !Array.isArray(ch.programs)) continue;
    for (const p of ch.programs) {
      const start = Date.parse(p?.eventStart || '');
      const stop = Date.parse(p?.eventEnd || '');
      if (!Number.isFinite(start) || !Number.isFinite(stop) || !p?.title) continue;
      out.push({ siteId, title: String(p.title), start, stop });
    }
  }
  return out;
}

type Fetcher = (url: string) => Promise<string | null>;

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

async function defaultFetcher(url: string): Promise<string | null> {
  const isTauri = typeof window !== 'undefined' && ('__TAURI_INTERNALS__' in window || '__TAURI__' in window);
  try {
    const signal = typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(GUIDE_FETCH_TIMEOUT_MS) : undefined;
    const headers = { 'User-Agent': BROWSER_UA, Accept: 'application/json' };
    const res = isTauri ? await tauriFetch(url, { method: 'GET', headers, signal }) : await globalThis.fetch(url, { method: 'GET', signal });
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}

interface Chunk { key: string; fetchedAt: number; ok: boolean; programmes: GuideProgramme[] }

const memory = new Map<string, Chunk>();
const inFlight = new Map<string, Promise<Chunk>>();
const storedKeys = new Set<string>();

function readStored(key: string): Chunk | null {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(CACHE_PREFIX + key) : null;
    return raw ? (JSON.parse(raw) as Chunk) : null;
  } catch {
    return null;
  }
}

function writeStored(chunk: Chunk): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(CACHE_PREFIX + chunk.key, JSON.stringify(chunk));
    storedKeys.add(CACHE_PREFIX + chunk.key);
  } catch {
    // Storage full or unavailable: the in-memory copy still works.
  }
}

function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Cache keys and URLs that cover [from, to] for a source. */
export function chunksFor(source: GuideSource, from: number, to: number): { key: string; url: string }[] {
  const out = new Map<string, string>();
  if (source === 'virgin') {
    const step = 6 * HOUR;
    for (let t = Math.floor(from / step) * step; t <= to; t += step) {
      const d = new Date(t).toISOString();
      const stamp = `${d.slice(0, 4)}${d.slice(5, 7)}${d.slice(8, 10)}${d.slice(11, 13)}0000`;
      out.set(`virgin:${stamp}`, `https://staticqbr-prod-gb.gnp.cloud.virgintvgo.virginmedia.com/eng/web/epg-service-lite/gb/en/events/segments/${stamp}`);
    }
  } else {
    const cc = source.slice('allente-'.length);
    for (let t = Date.parse(utcDay(from)); t <= to; t += 24 * HOUR) {
      const day = utcDay(t);
      out.set(`${source}:${day}`, `https://www.allente.${cc}/api/epg/refetch-epg-data?Start=${day}`);
    }
  }
  return [...out].map(([key, url]) => ({ key, url }));
}

async function loadChunk(source: GuideSource, key: string, url: string, fetcher: Fetcher, now: number): Promise<Chunk> {
  const cached = memory.get(key) || readStored(key);
  if (cached && now - cached.fetchedAt < (cached.ok ? GUIDE_TTL_MS : FAILURE_TTL_MS)) {
    memory.set(key, cached);
    return cached;
  }
  const pending = inFlight.get(key);
  if (pending) return pending;
  const p = (async (): Promise<Chunk> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), GUIDE_FETCH_TIMEOUT_MS); });
    const body = await Promise.race([fetcher(url).catch(() => null), timeout]).finally(() => clearTimeout(timer));
    let programmes: GuideProgramme[] | null = null;
    try {
      if (body) programmes = source === 'virgin' ? parseVirginSegment(body) : parseAllenteDay(body, source);
    } catch {
      programmes = null;
    }
    // A failed fetch keeps a stale good copy and is retried after 20 minutes.
    const chunk: Chunk = programmes
      ? { key, fetchedAt: now, ok: true, programmes }
      : cached?.ok
        ? { ...cached, fetchedAt: now - GUIDE_TTL_MS + FAILURE_TTL_MS }
        : { key, fetchedAt: now, ok: false, programmes: [] };
    memory.set(key, chunk);
    writeStored(chunk);
    return chunk;
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, p);
  return p;
}

export interface GuideOptions {
  fetcher?: Fetcher;
  now?: number;
  /** Sources to read; default all. Pass only sources with configured channels to save requests. */
  sources?: GuideSource[];
}

/** Programmes on the guide channels that name the fixture, live airings first. Never throws. */
export async function guideProgrammesForFixture(
  fx: GuideFixture,
  opts: GuideOptions = {}
): Promise<{ def: GuideChannelDef; programme: GuideProgramme; live: boolean }[]> {
  const fetcher = opts.fetcher || defaultFetcher;
  const now = opts.now ?? Date.now();
  const sources = opts.sources || (Object.keys(SITE_IDS) as GuideSource[]);
  const from = fx.start - WINDOW_BEFORE_MS;
  const to = fx.start + WINDOW_AFTER_MS;
  const jobs = sources.flatMap((s) => chunksFor(s, from, to).map((c) => ({ source: s, ...c })));
  const chunks = await Promise.all(jobs.map((j) => loadChunk(j.source, j.key, j.url, fetcher, now).then(
    (c) => ({ source: j.source, chunk: c }),
    () => null
  )));
  const defs = new Map(GUIDE_CHANNELS.map((d) => [`${d.source}:${d.siteId}`, d]));
  const seen = new Set<string>();
  const out: { def: GuideChannelDef; programme: GuideProgramme; live: boolean }[] = [];
  for (const r of chunks) {
    if (!r) continue;
    for (const p of r.chunk.programmes) {
      if (p.stop <= from || p.start >= to) continue;
      const def = defs.get(`${r.source}:${p.siteId}`);
      const id = `${r.source}:${p.siteId}:${p.start}`;
      if (!def || seen.has(id) || !programmeNamesFixture(p.title, fx)) continue;
      seen.add(id);
      out.push({ def, programme: p, live: isLiveAiring(p, fx.start) });
    }
  }
  return out.sort((a, b) => Number(b.live) - Number(a.live) || a.programme.start - b.programme.start);
}

/** Configured channels carrying the fixture per the football guide (title, start, stop, source, live). Live first. Never throws. */
export async function footballGuideMatches(fx: GuideFixture, channels: OwnerChannel[], opts: GuideOptions = {}): Promise<GuideMatch[]> {
  try {
    const owned = new Map<string, { ch: OwnerChannel; by: 'guide-id' | 'name' }[]>();
    for (const ch of channels) {
      const hit = guideChannelFor(ch);
      if (!hit) continue;
      const k = `${hit.def.source}:${hit.def.siteId}`;
      owned.set(k, [...(owned.get(k) || []), { ch, by: hit.by }]);
    }
    if (owned.size === 0) return [];
    const sources = [...new Set([...owned.keys()].map((k) => k.split(':')[0] as GuideSource))]
      .filter((s) => !opts.sources || opts.sources.includes(s));
    const progs = await guideProgrammesForFixture(fx, { ...opts, sources });
    const out: GuideMatch[] = [];
    for (const { def, programme, live } of progs) {
      for (const { ch, by } of owned.get(`${def.source}:${def.siteId}`) || []) {
        out.push({
          stream_id: ch.stream_id, channelName: ch.name, guideId: normaliseGuideId(def.guideIds[0]), matchedBy: by,
          title: programme.title, start: programme.start, stop: programme.stop, source: def.source, live,
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

/** Drops cached guide data (memory and stored copies). */
export function clearFootballGuideCache(): void {
  memory.clear();
  inFlight.clear();
  try {
    if (typeof localStorage === 'undefined') return;
    const keys = new Set(storedKeys);
    // Copies left by an earlier run, where the storage can list its keys.
    for (let i = typeof localStorage.length === 'number' ? localStorage.length - 1 : -1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith(CACHE_PREFIX)) keys.add(k);
    }
    for (const k of keys) localStorage.removeItem(k);
    storedKeys.clear();
  } catch {
    // No storage: nothing stored.
  }
}
