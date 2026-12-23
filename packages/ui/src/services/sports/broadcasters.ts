// Competition -> broadcaster defaults per country and broadcaster -> channel-name patterns.
// Sources for every row are listed in docs/sports-broadcasters.md; unverified rights are left out.
// Users override both tables with the 'sports_broadcaster_overrides' pref (see loadBroadcasterOverrides).

import { foldName } from './teamNames';
import { parseChannelLabel } from './channelLabels';

export interface BroadcasterDef {
  id: string;
  name: string;
  country: string; // lowercase ISO code
  /** Folded channel-name prefixes that belong to this broadcaster ("v sport", "tv 2 sport"). */
  channelPatterns: string[];
  /** Folded FotMob / listing names that mean this broadcaster ("viaplay", "v sport premier league"). */
  listingNames: string[];
  /** Folded words that mean another channel of the same name ("nbc news", "nbc sports bay area"). */
  exclude?: string[];
}

export const BROADCASTERS: BroadcasterDef[] = [
  { id: 'viaplay-no', name: 'Viaplay', country: 'no', channelPatterns: ['v sport', 'vsport', 'viaplay'], listingNames: ['viaplay', 'v sport'] },
  { id: 'tv2-no', name: 'TV 2', country: 'no', channelPatterns: ['tv 2 sport', 'tv2 sport', 'tv 2 play', 'tv2 play'], listingNames: ['tv 2', 'tv2'] },
  { id: 'dazn-no', name: 'DAZN', country: 'no', channelPatterns: ['dazn'], listingNames: ['dazn'] },
  { id: 'disney-no', name: 'Disney+', country: 'no', channelPatterns: ['disney plus'], listingNames: ['disney'] },
  { id: 'tv3-no', name: 'TV3', country: 'no', channelPatterns: ['tv3'], listingNames: ['tv3'] },
  { id: 'sky-gb', name: 'Sky Sports', country: 'gb', channelPatterns: ['sky sports'], listingNames: ['sky sports', 'now'] },
  { id: 'tnt-gb', name: 'TNT Sports', country: 'gb', channelPatterns: ['tnt sports', 'tnt sport', 'bt sport'], listingNames: ['tnt sports', 'hbo max', 'discovery'] },
  { id: 'bbc-gb', name: 'BBC', country: 'gb', channelPatterns: ['bbc one', 'bbc two', 'bbc 1', 'bbc 2', 'bbc1', 'bbc2', 'bbc scotland', 'bbc wales'], listingNames: ['bbc'] },
  { id: 'itv-gb', name: 'ITV', country: 'gb', channelPatterns: ['itv1', 'itv 1', 'itv4', 'itv 4', 'itv'], listingNames: ['itv', 'stv'] },
  { id: 'amazon-gb', name: 'Prime Video', country: 'gb', channelPatterns: ['prime video', 'amazon prime', 'amazon'], listingNames: ['amazon', 'prime video'] },
  { id: 'premier-gb', name: 'Premier Sports', country: 'gb', channelPatterns: ['premier sports', 'premier sport'], listingNames: ['premier sports'] },
  // Sweden and Denmark come after NO and GB so a pattern tie on an untagged channel keeps its old owner.
  { id: 'viaplay-se', name: 'Viaplay', country: 'se', channelPatterns: ['v sport', 'vsport', 'viaplay', 'v fotboll'], listingNames: ['viaplay', 'v sport', 'v ultra'] },
  { id: 'tv4-se', name: 'TV4', country: 'se', channelPatterns: ['tv4 fotboll', 'tv4 football', 'tv4 sport', 'tv4 live'], listingNames: ['tv4'] },
  { id: 'dazn-se', name: 'DAZN', country: 'se', channelPatterns: ['dazn'], listingNames: ['dazn'] },
  { id: 'amazon-se', name: 'Prime Video', country: 'se', channelPatterns: ['prime video', 'amazon prime'], listingNames: ['prime video', 'amazon'] },
  { id: 'viaplay-dk', name: 'Viaplay', country: 'dk', channelPatterns: ['v sport', 'vsport', 'viaplay', 'tv3 max', 'tv3 sport', 'tv3 plus'], listingNames: ['viaplay', 'v sport', 'viasat', 'tv3'] },
  { id: 'tv2-dk', name: 'TV 2', country: 'dk', channelPatterns: ['tv 2 sport', 'tv2 sport'], listingNames: ['tv 2', 'tv2'] },
  { id: 'see-dk', name: 'See', country: 'dk', channelPatterns: ['see'], listingNames: ['see'] },
  { id: 'dazn-dk', name: 'DAZN', country: 'dk', channelPatterns: ['dazn'], listingNames: ['dazn'] },
  { id: 'amazon-dk', name: 'Prime Video', country: 'dk', channelPatterns: ['prime video', 'amazon prime'], listingNames: ['prime video', 'amazon'] },
  // English-speaking countries outside the user's order; their rows rank after it (see regionOrder).
  {
    id: 'nbc-us', name: 'NBC', country: 'us', channelPatterns: ['nbc'], listingNames: ['nbc', 'nbcsn'],
    exclude: ['news', 'bravo', 'lx', 'comedy', 'vault', 'universo', 'telemundo', 'sports now', 'sports bay area', 'sports boston', 'sports california', 'sports philadelphia', 'sports chicago', 'sports washington'],
  },
  { id: 'usa-us', name: 'USA Network', country: 'us', channelPatterns: ['usa network', 'usa net'], listingNames: ['usa network', 'usa net'] },
  { id: 'peacock-us', name: 'Peacock', country: 'us', channelPatterns: ['peacock'], listingNames: ['peacock'], exclude: ['original', 'espanol'] },
  { id: 'cbs-us', name: 'CBS Sports', country: 'us', channelPatterns: ['cbs sports network', 'cbs sports golazo', 'cbssn'], listingNames: ['cbs sports', 'paramount'] },
  { id: 'fox-us', name: 'FOX Sports', country: 'us', channelPatterns: ['fox sports 1', 'fox sports 2', 'fs1', 'fs2', 'fox soccer plus'], listingNames: ['fox sports', 'fox soccer', 'fox one'] },
  { id: 'bein-us', name: 'beIN SPORTS', country: 'us', channelPatterns: ['bein sports'], listingNames: ['bein sports'], exclude: ['espanol'] },
  { id: 'fubo-ca', name: 'Fubo', country: 'ca', channelPatterns: ['fubo'], listingNames: ['fubo'] },
  { id: 'dazn-ca', name: 'DAZN', country: 'ca', channelPatterns: ['dazn'], listingNames: ['dazn'] },
  { id: 'stan-au', name: 'Stan Sport', country: 'au', channelPatterns: ['stan sport'], listingNames: ['stan sport', 'stan'] },
  { id: 'bein-au', name: 'beIN SPORTS', country: 'au', channelPatterns: ['bein sports'], listingNames: ['bein sports'] },
  { id: 'sky-nz', name: 'Sky Sport', country: 'nz', channelPatterns: ['sky sport', 'sky sports'], listingNames: ['sky sport', 'sky sports'] },
  { id: 'sky-ie', name: 'Sky Sports', country: 'ie', channelPatterns: ['sky sports'], listingNames: ['sky sports'] },
  { id: 'tnt-ie', name: 'TNT Sports', country: 'ie', channelPatterns: ['tnt sports', 'tnt sport'], listingNames: ['tnt sports'] },
  { id: 'premier-ie', name: 'Premier Sports', country: 'ie', channelPatterns: ['premier sports', 'premier sport'], listingNames: ['premier sports'] },
  { id: 'supersport-za', name: 'SuperSport', country: 'za', channelPatterns: ['supersport', 'supersports'], listingNames: ['supersport', 'dstv'] },
];

/** Default rights holders per competition and country (2026-27 season, verified 2026-12-23). */
export const DEFAULT_COMPETITION_BROADCASTERS: Record<string, Record<string, string[]>> = {
  'soccer-eng.1': {
    no: ['viaplay-no'], se: ['viaplay-se'], dk: ['viaplay-dk'], gb: ['sky-gb', 'tnt-gb'],
    us: ['nbc-us', 'usa-us', 'peacock-us'], ca: ['fubo-ca'], au: ['stan-au'], nz: ['sky-nz'],
    ie: ['sky-ie', 'tnt-ie', 'premier-ie'], za: ['supersport-za'],
  },
  'soccer-eng.2': { no: ['viaplay-no'], se: ['viaplay-se'], dk: ['viaplay-dk'], gb: ['sky-gb'] },
  'soccer-eng.fa': { no: ['viaplay-no'], gb: ['tnt-gb', 'bbc-gb'] },
  'soccer-eng.league_cup': { no: ['viaplay-no'], gb: ['sky-gb', 'itv-gb'] },
  'soccer-eng.charity': { gb: ['tnt-gb'] },
  'soccer-uefa.champions': { no: ['tv2-no'], gb: ['tnt-gb', 'amazon-gb'] },
  'soccer-uefa.europa': { no: ['viaplay-no', 'tv2-no'], gb: ['tnt-gb'] },
  'soccer-uefa.europa.conf': { no: ['viaplay-no', 'tv2-no'], gb: ['tnt-gb'] },
  'soccer-uefa.super_cup': { gb: ['tnt-gb'] },
  'soccer-esp.1': { no: ['viaplay-no'], gb: ['premier-gb'] },
  'soccer-esp.copa_del_rey': { no: ['disney-no'], gb: ['premier-gb'] },
  'soccer-ita.coppa_italia': { gb: ['premier-gb'] },
  'soccer-ger.1': { no: ['viaplay-no'] },
  'soccer-fra.1': { no: ['viaplay-no'] },
};

export interface BroadcasterOverrides {
  /** Extra or replacement broadcasters ({ id, name, country, channelPatterns, listingNames }). */
  broadcasters?: BroadcasterDef[];
  /** competition id -> country -> broadcaster ids; replaces the default row for that country. */
  competitions?: Record<string, Record<string, string[]>>;
  /** Country order for listings and region preference, e.g. ['no', 'gb']. */
  countries?: string[];
  /** More countries whose listings are read for the stream search only, ranked after `countries` ([] turns them off). */
  englishCountries?: string[];
}

export const DEFAULT_COUNTRY_ORDER = ['no', 'se', 'dk', 'gb'];
// FotMob /tv-guide/<code> pages checked 2026-12-23: all six return JSON-LD listings.
export const DEFAULT_ENGLISH_COUNTRIES = ['us', 'ca', 'au', 'nz', 'ie', 'za'];

export interface BroadcasterTables {
  broadcasters: BroadcasterDef[];
  competitions: Record<string, Record<string, string[]>>;
  countries: string[];
  englishCountries: string[];
}

export function mergeBroadcasterTables(overrides?: BroadcasterOverrides | null): BroadcasterTables {
  const byId = new Map(BROADCASTERS.map((b) => [b.id, b]));
  for (const b of overrides?.broadcasters || []) {
    if (b?.id && Array.isArray(b.channelPatterns)) {
      byId.set(b.id, {
        ...b,
        country: (b.country || '').toLowerCase(),
        channelPatterns: b.channelPatterns.map(foldName).filter(Boolean),
        listingNames: (b.listingNames || []).map(foldName).filter(Boolean),
        exclude: (b.exclude || []).map(foldName).filter(Boolean),
      });
    }
  }
  const competitions: Record<string, Record<string, string[]>> = {};
  for (const [comp, row] of Object.entries(DEFAULT_COMPETITION_BROADCASTERS)) competitions[comp] = { ...row };
  for (const [comp, row] of Object.entries(overrides?.competitions || {})) {
    competitions[comp] = { ...(competitions[comp] || {}), ...row };
  }
  const countries = overrides?.countries?.length ? overrides.countries.map((c) => c.toLowerCase()) : DEFAULT_COUNTRY_ORDER;
  const english = Array.isArray(overrides?.englishCountries) ? overrides.englishCountries.map((c) => c.toLowerCase()) : DEFAULT_ENGLISH_COUNTRIES;
  const englishCountries = english.filter((c) => !countries.includes(c));
  return { broadcasters: [...byId.values()], competitions, countries, englishCountries };
}

export interface NormalisedChannel {
  /** Folded name without region tags and quality words ("v sport premier league 1"). */
  base: string;
  /** Countries named by the name, its category or its EPG id, strongest first ("no"). */
  regions: string[];
}

/** "NO| V SPORT PREMIER LEAGUE 1 FHD" -> { base: "v sport premier league 1", regions: ["no"] }. */
export function normaliseChannelName(name: string, categoryName?: string, epgId?: string | null): NormalisedChannel {
  const { base, regions } = parseChannelLabel(name, categoryName, epgId);
  return { base, regions };
}

// Listing names carry a country tag too: "V sport Premier League 1 NO", "TV 2 Play (NO)".
export function normaliseListingName(name: string): string {
  return normaliseChannelName(name).base;
}

export const PL_SHORT: [RegExp, string][] = [
  [/\bpremier league\b/g, 'pl'],
  [/\bchampions league\b/g, 'cl'],
  [/\bmain event\b/g, 'me'],
];

/** Forms a listed channel can take in a provider list: full and short ("v sport pl 1", "vsport ..."). */
export function channelNameForms(base: string): string[] {
  const forms = new Set([base]);
  let short = base;
  for (const [re, rep] of PL_SHORT) short = short.replace(re, rep);
  forms.add(short);
  for (const f of [...forms]) {
    forms.add(f.replace(/^v sport\b/, 'vsport'));
    forms.add(f.replace(/^tv 2\b/, 'tv2'));
    forms.add(f.replace(/^tv2\b/, 'tv 2'));
  }
  // Swedish and Danish listing names that differ from the channel names ("V Ultra HD" is "V Sport Ultra").
  for (const f of [...forms]) {
    forms.add(f.replace(/^(v|viasat) ultra\b/, 'v sport ultra'));
    forms.add(f.replace(/^v sport football\b/, 'v fotboll'));
  }
  // "Sky Sports Premier League" is "NZ: SKY SPORT PREMIER LEAGUE" in provider lists, and the other way round.
  for (const f of [...forms]) {
    forms.add(f.replace(/\bsports\b/, 'sport'));
    forms.add(f.replace(/\bsport\b/, 'sports'));
  }
  return [...forms];
}

/** Longest pattern wins; with regions given, only broadcasters of those countries count. */
export function broadcasterForChannel(base: string, tables: BroadcasterTables, regions: string[] = []): BroadcasterDef | null {
  let best: BroadcasterDef | null = null;
  let bestLen = 0;
  for (const b of tables.broadcasters) {
    if (regions.length > 0 && !regions.includes(b.country)) continue;
    // An untagged "4K: SKY SPORT" belongs to the user's countries, never to Sky NZ.
    if (regions.length === 0 && !tables.countries.includes(b.country)) continue;
    if (b.exclude?.some((w) => ` ${base} `.includes(` ${w} `))) continue;
    for (const p of b.channelPatterns) {
      if ((base === p || base.startsWith(p + ' ') || base.startsWith(p)) && p.length > bestLen) {
        best = b;
        bestLen = p.length;
      }
    }
  }
  return best;
}

/** Broadcaster ids a listing name stands for in a country ("Viaplay NO" -> viaplay-no). */
export function broadcastersForListingName(name: string, country: string, tables: BroadcasterTables): BroadcasterDef[] {
  const folded = normaliseListingName(name);
  // An app or web stream ("NBC Sports app", "Sky Sports+ app") says nothing about the TV channels.
  if (/\b(app|online)$/.test(folded)) return [];
  return tables.broadcasters.filter(
    (b) => b.country === country && b.listingNames.some((n) => folded === n || folded.startsWith(n + ' '))
  );
}

export const BROADCASTER_OVERRIDES_PREF = 'sports_broadcaster_overrides';

export function parseBroadcasterOverrides(raw: string | null | undefined): BroadcasterOverrides | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as BroadcasterOverrides) : null;
  } catch {
    return null;
  }
}
