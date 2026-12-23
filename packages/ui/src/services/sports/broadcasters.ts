// Competition -> broadcaster defaults per country and broadcaster -> channel-name patterns.
// Sources for every row are listed in docs/sports-broadcasters.md; unverified rights are left out.
// Users override both tables with the 'sports_broadcaster_overrides' pref (see loadBroadcasterOverrides).

import { foldName } from './teamNames';

export interface BroadcasterDef {
  id: string;
  name: string;
  country: string; // lowercase ISO code
  /** Folded channel-name prefixes that belong to this broadcaster ("v sport", "tv 2 sport"). */
  channelPatterns: string[];
  /** Folded FotMob / listing names that mean this broadcaster ("viaplay", "v sport premier league"). */
  listingNames: string[];
}

export const BROADCASTERS: BroadcasterDef[] = [
  { id: 'viaplay-no', name: 'Viaplay', country: 'no', channelPatterns: ['v sport', 'vsport', 'viaplay'], listingNames: ['viaplay', 'v sport'] },
  { id: 'tv2-no', name: 'TV 2', country: 'no', channelPatterns: ['tv 2 sport', 'tv2 sport', 'tv 2 play', 'tv2 play'], listingNames: ['tv 2', 'tv2'] },
  { id: 'dazn-no', name: 'DAZN', country: 'no', channelPatterns: ['dazn'], listingNames: ['dazn'] },
  { id: 'disney-no', name: 'Disney+', country: 'no', channelPatterns: ['disney'], listingNames: ['disney'] },
  { id: 'tv3-no', name: 'TV3', country: 'no', channelPatterns: ['tv3'], listingNames: ['tv3'] },
  { id: 'sky-gb', name: 'Sky Sports', country: 'gb', channelPatterns: ['sky sports'], listingNames: ['sky sports', 'now'] },
  { id: 'tnt-gb', name: 'TNT Sports', country: 'gb', channelPatterns: ['tnt sports', 'tnt sport', 'bt sport'], listingNames: ['tnt sports', 'hbo max', 'discovery'] },
  { id: 'bbc-gb', name: 'BBC', country: 'gb', channelPatterns: ['bbc one', 'bbc two', 'bbc 1', 'bbc 2', 'bbc1', 'bbc2', 'bbc scotland', 'bbc wales'], listingNames: ['bbc'] },
  { id: 'itv-gb', name: 'ITV', country: 'gb', channelPatterns: ['itv1', 'itv 1', 'itv4', 'itv 4', 'itv'], listingNames: ['itv', 'stv'] },
  { id: 'amazon-gb', name: 'Prime Video', country: 'gb', channelPatterns: ['prime video', 'amazon prime', 'amazon'], listingNames: ['amazon', 'prime video'] },
  { id: 'premier-gb', name: 'Premier Sports', country: 'gb', channelPatterns: ['premier sports', 'premier sport'], listingNames: ['premier sports'] },
];

/** Default rights holders per competition and country (2026-27 season, verified 2026-12-23). */
export const DEFAULT_COMPETITION_BROADCASTERS: Record<string, Record<string, string[]>> = {
  'soccer-eng.1': { no: ['viaplay-no'], gb: ['sky-gb', 'tnt-gb'] },
  'soccer-eng.2': { no: ['viaplay-no'], gb: ['sky-gb'] },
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
}

export const DEFAULT_COUNTRY_ORDER = ['no', 'gb'];

export interface BroadcasterTables {
  broadcasters: BroadcasterDef[];
  competitions: Record<string, Record<string, string[]>>;
  countries: string[];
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
      });
    }
  }
  const competitions: Record<string, Record<string, string[]>> = {};
  for (const [comp, row] of Object.entries(DEFAULT_COMPETITION_BROADCASTERS)) competitions[comp] = { ...row };
  for (const [comp, row] of Object.entries(overrides?.competitions || {})) {
    competitions[comp] = { ...(competitions[comp] || {}), ...row };
  }
  const countries = overrides?.countries?.length ? overrides.countries.map((c) => c.toLowerCase()) : DEFAULT_COUNTRY_ORDER;
  return { broadcasters: [...byId.values()], competitions, countries };
}

// Region tags providers put in front of or after channel names.
const REGION_TAGS: Record<string, string[]> = {
  no: ['no', 'nor', 'norway', 'norge', 'norsk', 'nordic', 'nordics', 'scandinavia'],
  gb: ['uk', 'gb', 'en', 'eng', 'united kingdom', 'england', 'british'],
  se: ['se', 'swe', 'sweden', 'sverige'],
  dk: ['dk', 'den', 'denmark', 'danmark'],
  fi: ['fi', 'fin', 'finland'],
  us: ['us', 'usa'],
  de: ['de', 'ger', 'germany', 'deutschland'],
};
const QUALITY = new Set(['hd', 'fhd', 'uhd', 'sd', '4k', '8k', 'hevc', 'h265', 'h264', '50fps', '60fps', 'fps', 'raw', 'vip', 'backup', 'live']);
const KNOWN_TAGS = new Set(Object.values(REGION_TAGS).flat());

export interface NormalisedChannel {
  /** Folded name without region tags and quality words ("v sport premier league 1"). */
  base: string;
  /** Countries named by tags in the channel name or its category ("no"). */
  regions: string[];
}

/** "NO| V SPORT PREMIER LEAGUE 1 FHD" -> { base: "v sport premier league 1", regions: ["no"] }. */
export function normaliseChannelName(name: string, categoryName?: string): NormalisedChannel {
  const regions = new Set<string>();
  const tagMatch = (folded: string) => {
    for (const [country, tags] of Object.entries(REGION_TAGS)) {
      if (tags.some((t) => ` ${folded} `.includes(` ${t} `))) regions.add(country);
    }
  };
  // Prefixes like "NO|", "|NO|", "NO:", "[NO]", "(NO)" and suffixes like " NO" / "(NO)".
  const raw = name.replace(/[ᴴᴰ⁴ᴷ]+/g, ' ');
  const prefix = /^\s*[[(|]*\s*([A-Za-z]{2,3}(?:\s*[-/]\s*[A-Za-z]{2,3})?)\s*[\])|:»>-]+\s*/.exec(raw);
  let rest = raw;
  const prefixTag = prefix ? foldName(prefix[1]) : '';
  if (prefix && (KNOWN_TAGS.has(prefixTag) || prefixTag.replace(/ /g, '').length === 2)) {
    tagMatch(prefixTag);
    rest = raw.slice(prefix[0].length);
  }
  const words = foldName(rest).split(' ').filter(Boolean);
  while (words.length > 1 && QUALITY.has(words[words.length - 1])) words.pop();
  const last = words[words.length - 1];
  const regionSuffix = Object.entries(REGION_TAGS).find(([, tags]) => tags.includes(last));
  if (words.length > 1 && regionSuffix) {
    regions.add(regionSuffix[0]);
    words.pop();
    while (words.length > 1 && QUALITY.has(words[words.length - 1])) words.pop();
  }
  if (categoryName) tagMatch(foldName(categoryName));
  return { base: words.join(' '), regions: [...regions] };
}

// Listing names carry a country tag too: "V sport Premier League 1 NO", "TV 2 Play (NO)".
export function normaliseListingName(name: string): string {
  return normaliseChannelName(name).base;
}

const PL_SHORT: [RegExp, string][] = [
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
  return [...forms];
}

export function broadcasterForChannel(base: string, tables: BroadcasterTables): BroadcasterDef | null {
  let best: BroadcasterDef | null = null;
  let bestLen = 0;
  for (const b of tables.broadcasters) {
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
