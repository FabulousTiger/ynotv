// Reads what an IPTV channel label says besides the channel: country prefix, quality tags,
// separator and empty event rows, film/24-7 categories, dates of event channels, language.
// Pure; used by the sports stream ranking. See docs/sports-broadcasters.md.

import { foldName } from './teamNames';

export type ChannelKind = 'live' | 'separator' | 'placeholder' | 'ended' | 'event' | 'vod';
export type LanguageGroup = 'no' | 'scandinavian' | 'en';
export const LANGUAGE_GROUPS: LanguageGroup[] = ['no', 'scandinavian', 'en'];

export interface ChannelLabel {
  /** Folded name without prefix, region tags and quality words ("v sport premier league 1"). */
  base: string;
  /** Countries named by the name, its category or its EPG id, strongest first ("no"). */
  regions: string[];
  kind: ChannelKind;
  /** Higher is better: FHD, HD, RAW, UHD, plain, SD; HEVC and backup copies lower. */
  quality: number;
  /** Day/month dates written in the name of an event channel. */
  dates: { day: number; month: number; year?: number }[];
}

// Superscript and modifier letters providers use for tags (ᴴᴰ ᴿᴬᵂ ⱽᴵᴾ ³⁸⁴⁰ᴾ ʰᵉᵛᶜ ⁽ᴮᴷ²⁾).
export const SUPERSCRIPT = /[²³¹ʰ-˿ᴬ-ᵪᶛ-ᶿ⁰-₟ⱼⱽ]+/g;

const CODE_ALIASES: Record<string, string> = {
  uk: 'gb', en: 'gb', eng: 'gb', fl: 'fi', nor: 'no', swe: 'se', den: 'dk', ger: 'de', usa: 'us', irl: 'ie', aus: 'au', rsa: 'za', alb: 'al',
};
// Service prefixes that name a country's platform ("DSTV: Supersport PL [HD]" is South Africa's DStv).
const SERVICE_REGION: Record<string, string> = { dstv: 'za' };
// Region words in old-style categories and suffixes ("NORWAY | Stadium", "TV 2 Play (NO)").
const REGION_WORDS: Record<string, string[]> = {
  no: ['no', 'nor', 'norway', 'norge', 'norsk', 'nordic', 'nordics', 'scandinavia'],
  gb: ['uk', 'gb', 'en', 'eng', 'united kingdom', 'england', 'british'],
  se: ['se', 'swe', 'sweden', 'sverige'],
  dk: ['dk', 'den', 'denmark', 'danmark'],
  fi: ['fi', 'fin', 'finland', 'suomi'],
  us: ['us', 'usa', 'united states'],
  de: ['de', 'ger', 'germany', 'deutschland'],
  ie: ['ie', 'irl', 'ireland', 'roi'],
  ca: ['ca', 'canada'],
  au: ['au', 'aus', 'australia'],
  nz: ['nz', 'new zealand'],
  za: ['za', 'rsa', 'south africa'],
  ua: ['ukraine'],
  al: ['albania'],
};
const REGION_WORD_SET = new Set(Object.values(REGION_WORDS).flat());
// Two-letter heads that are services or quality, not countries ("4K:", "VIP:", "T2:"); "CL:" is Chile.
const NOT_REGION = new Set(['4k', '8k', 'hd', 'sd', 'tv', 'pl', 'el']);

const QUALITY_WORDS: Record<string, number> = {
  fhd: 6, '1080p': 6, hd: 5, raw: 4, uhd: 3, '4k': 3, '8k': 3, '3840p': 3, '2160p': 3, sd: 0,
};
const QUALITY_ADJUST: Record<string, number> = {
  hevc: -1, h265: -1, '50fps': 1, '60fps': 1, backup: -2, bk: -2, bk1: -2, bk2: -2, bk3: -2,
};
const TAIL_WORDS = new Set([
  ...Object.keys(QUALITY_WORDS), ...Object.keys(QUALITY_ADJUST), 'h264', 'fps', 'vip', 'live', 'multi', 'audio', 'sub',
  'exclusive', 'dolby', 'atmos', '50', '60',
]);
const VOD_CATEGORY = /\b(24 7|cinema|cine|movies?|films?|filme|filmy|vod|replay|replays|radio|kids|adults?|music|series|seriale|tv shows|documentar\w*|christmas)\b/;
const VOD_NAME = /\b(24 7|movies?|cinema|films?|replay)\b/;
const EVENT_CATEGORY = /\b(ppv|events?)\b/;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function code(raw: string): string | null {
  const c = raw.toLowerCase();
  if (!/^[a-z]{2,3}$/.test(c) || NOT_REGION.has(c)) return null;
  if (c.length === 3 && !CODE_ALIASES[c]) return null;
  return CODE_ALIASES[c] || c;
}

const UHD_TAGS = new Set(['uhd', '4k', '2160p', '3840p']);

// Provider spellings of one station, only where the label's country makes them unambiguous:
// "SKY SPORT" is Sky Sports in the UK (its own brand in DE, IT and NZ), "VIAPLAY TV3 MAX" names the service first.
function stationSpelling(base: string, region: string | undefined, uhd: boolean): string {
  let out = base;
  if (region === 'gb' || region === 'ie') out = out.replace(/^sky sport(?= )/, 'sky sports');
  // Sky's UHD channels are listed as "Sky Sports UHD 1"; providers write "SKY SPORTS 1 UHD".
  if (uhd && (region === 'gb' || region === 'ie' || !region)) out = out.replace(/^sky sports ([12])$/, 'sky sports uhd $1');
  if (region === 'no' || region === 'se' || region === 'dk') out = out.replace(/^(viaplay )?tv 3\b/, '$1tv3').replace(/^viaplay (?=(tv3|v sport)\b)/, '');
  if (region === 'dk') out = out.replace(/^viaplay see$/, 'see');
  return out;
}

/** The parts of a channel name between "|", ":" and " - ", folded and without quality words. */
export function labelSegments(name: string): string[] {
  return name.replace(SUPERSCRIPT, ' ').split(/[|:]|\s[-–]\s/).map((part) => {
    const words = foldName(part).split(' ').filter(Boolean);
    while (words.length > 0 && TAIL_WORDS.has(words[words.length - 1])) words.pop();
    return words.join(' ');
  }).filter(Boolean);
}

function regionWords(folded: string, into: string[]): void {
  for (const [country, words] of Object.entries(REGION_WORDS)) {
    if (words.some((w) => ` ${folded} `.includes(` ${w} `)) && !into.includes(country)) into.push(country);
  }
}

function categoryRegion(category: string): string | null {
  const head = /^\s*([A-Za-z]{2,3})\s*\|/.exec(category);
  if (!head) return null;
  if (/\bukraine\b/i.test(category)) return 'ua';
  // "PL| Liga Sportowa" is Poland; a "PL:" name head may be the Premier League, so only the category counts.
  if (head[1].toLowerCase() === 'pl' && !/\bpremier\b/i.test(category)) return 'pl';
  return code(head[1]);
}

// Country names spelled out in a category ("LAT| Vista MEXICO VIP", "ASIA| Vista BANGLADESH"); a few are also words or US states.
const NOT_COUNTRY_NAME = new Set(['eu', 'un', 'ez', 'qo', 'xa', 'xb', 'zz', 'je', 'td', 'jo', 'ge', 'tr']);
let countryNameList: [string, string][] | null = null;
const countryNameCache = new Map<string, string | null>();
function countryNamed(folded: string): string | null {
  const cached = countryNameCache.get(folded);
  if (cached !== undefined) return cached;
  if (!countryNameList) {
    countryNameList = [];
    try {
      const names = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
      for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
        const cc = String.fromCharCode(a, b);
        const n = names.of(cc);
        if (n && n !== cc && !NOT_COUNTRY_NAME.has(cc.toLowerCase())) countryNameList.push([foldName(n), cc.toLowerCase()]);
      }
    } catch {
      // No region names in this runtime: categories keep their explicit codes only.
    }
    countryNameList.sort((x, y) => y[0].length - x[0].length); // "Equatorial Guinea" before "Guinea"
  }
  const hit = countryNameList.find(([n]) => ` ${folded} `.includes(` ${n} `));
  const found = hit ? CODE_ALIASES[hit[1]] || hit[1] : null;
  countryNameCache.set(folded, found);
  return found;
}

function parseDates(raw: string): ChannelLabel['dates'] {
  const out: ChannelLabel['dates'] = [];
  const add = (day: number, month: number, year?: number): boolean => {
    const ok = month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(year ?? 2024, month, 0)).getUTCDate();
    if (ok) out.push({ day, month, year });
    return ok;
  };
  for (const m of raw.matchAll(/\b(20\d\d)([-./])(\d\d)\2(\d\d)(?!\d)/g)) add(+m[4], +m[3], +m[1]);
  for (const m of raw.matchAll(/(?<![\d:]|\d[-./])(\d{1,2})([-./])(\d{1,2})(?:\2(\d{4}|\d{2}))?(?![\d:]|[-./]\d)/g)) {
    const [, a, sep, b, y] = m;
    // "2-1" is a score and "1.1" or "1.1.1" a version: dots and dashes need two-digit parts, or a year.
    if (sep !== '/' && !(a.length === 2 && b.length === 2) && !(y && +y >= 20)) continue;
    const year = y ? +y % 100 + 2000 : undefined;
    // Both readings: European d/m and US m/d ("NFL | 1/3 1pm Packers at Lions"); dots are European ("12.30" is a time).
    const european = add(+a, +b, year);
    if (a !== b && (sep !== '.' || (y && !european))) add(+b, +a, year);
  }
  const mon = MONTHS.join('|');
  const monthOf = (word: string) => MONTHS.indexOf(word.toLowerCase().slice(0, 3)) + 1;
  for (const m of raw.matchAll(new RegExp(`\\b(${mon})[a-z]*\\.?\\s+(\\d{1,2})\\b`, 'gi'))) add(+m[2], monthOf(m[1]));
  for (const m of raw.matchAll(new RegExp(`\\b(\\d{1,2})\\.?\\s+(${mon})[a-z]*\\b`, 'gi'))) add(+m[1], monthOf(m[2]));
  return out;
}

/** "NO: V SPORT PREMIER LEAGUE 1 [ᴿᴬᵂ]" in "NO| NORWAY Extra ᴴᴰ/ᴿᴬᵂ" -> base "v sport premier league 1", regions ["no"]. */
export function parseChannelLabel(name: string, categoryName?: string, epgId?: string | null): ChannelLabel {
  const tags: string[] = [];
  // "beIN SP⚽RTS 7 ENGLISH": a ball standing in for the letter o.
  let raw = (name || '').replace(/(?<=[A-Za-z])⚽(?=[A-Za-z])/g, 'o').replace(SUPERSCRIPT, (s) => {
    tags.push(...s.normalize('NFKD').toLowerCase().replace(/[()]/g, ' ').split(/\s+/).filter(Boolean));
    return ' ';
  });
  const category = categoryName || '';
  const foldedCategory = foldName(category.replace(SUPERSCRIPT, ' '));
  const regions: string[] = [];
  let kind: ChannelKind = 'live';

  if (/^\s*(ended|end)\s*\|/i.test(raw)) kind = 'ended';
  else if (/no event streaming/i.test(raw)) kind = 'placeholder';
  else if (/^\s*[#=*~_-]{2,}|[#=*~]{2,}\s*$/.test(raw)) kind = 'separator';
  else if (/^\s*:/.test(raw)) kind = 'placeholder';

  // "CA EN: TSN-1 FHD" is Canada's English feed, not a channel called "en tsn 1".
  const canadaEnglish = /^\s*CA\s+EN\s*[:|]\s*/i.exec(raw);
  if (canadaEnglish) {
    regions.push('ca');
    raw = raw.slice(canadaEnglish[0].length);
  }

  // Head prefixes: "NO:", "NO|", "|NO|", "[NO]", "(NO)", "VIP:", "4K:", "AU (STAN 46) |", "UK-VISTA|".
  const withService = /^\s*([A-Za-z]{2,3})\s*\([^)]*\)\s*[|:]\s*/.exec(raw);
  let head = canadaEnglish ? null : withService || /^\s*[[(|]*\s*([A-Z]{2,3}-[A-Z0-9+]{4,8}|[^\s:|\])[(]{1,5}(?:\s*[-/]\s*[A-Za-z]{2,3})?)\s*[\])|:»>]+\s*/.exec(raw);
  // "SKY-SPORTS: 1" is a channel name; only "UK-VISTA|" with a country first is a service prefix,
  // or "PL-ARENA|" when the category names that country ("PL| Liga Sportowa").
  const catRegion = categoryRegion(category);
  if (head && !withService && /^[A-Z]{2,3}-[A-Z0-9+]{4,8}$/.test(head[1])) {
    const prefix = head[1].split('-')[0];
    if (!code(prefix) && !(catRegion && prefix.toLowerCase() === catRegion)) head = null;
  }
  if (head) {
    const parts = head[1].split(/\s*[-/]\s*/);
    const c = code(parts[0]) || (REGION_WORD_SET.has(head[1].toLowerCase()) ? code(head[1]) : null) || SERVICE_REGION[head[1].toLowerCase()];
    // "AF: HORIZON GOSPEL" in "FR| Arena Plus AFRICA" is Africa, not Afghanistan.
    if (c && !(c === 'af' && /\bafrica\b/.test(foldedCategory))) regions.push(c);
    raw = raw.slice(head[0].length);
  }
  // "NO V SPORT 1" without a separator, when the category says the same country.
  const bare = /^\s*([A-Za-z]{2})\s+/.exec(raw);
  if (!head && !canadaEnglish && bare && catRegion && code(bare[1]) === catRegion) raw = raw.slice(bare[0].length);

  // "V SPORT 1 LIVE" is V Sport Live 1, another channel than V Sport 1.
  const words = foldName(raw).replace(/^v sport (\d+) live\b/, 'v sport live $1').split(' ').filter(Boolean);
  const tail: string[] = [];
  const popTail = () => {
    // "4K & 2160P" leaves an "and" between two tags.
    while (words.length > 1 && (TAIL_WORDS.has(words[words.length - 1]) || words[words.length - 1] === 'and')) tail.push(words.pop()!);
  };
  popTail();
  const last = words[words.length - 1];
  const suffix = words.length > 1 ? Object.entries(REGION_WORDS).find(([, w]) => w.includes(last)) : undefined;
  if (suffix) {
    if (!regions.includes(suffix[0])) regions.push(suffix[0]);
    words.pop();
    popTail();
  }
  // "UK: ..." inside "UK| UKRAINE": the same head code, read the way the category spells it out.
  const catHead = /^\s*([A-Za-z]{2,3})\s*\|/.exec(category)?.[1].toLowerCase();
  if (catRegion && head && catHead === head[1].toLowerCase() && regions[0] !== catRegion) regions.splice(0, 1, catRegion);
  else if (catRegion && !regions.includes(catRegion)) regions.push(catRegion);
  // "AUS| ORF 1" in "AT| Vista AUSTRIA": AUS is Austria here, not Australia.
  if (catRegion === 'at' && head?.[1].toLowerCase() === 'aus') regions.splice(0, regions.length, 'at');
  if (!catRegion && foldedCategory) regionWords(foldedCategory, regions);
  if (regions.length === 0 && !catRegion && foldedCategory) {
    const named = countryNamed(foldedCategory);
    if (named) regions.push(named);
  }
  // EPG ids end or start with the country: "polsatsport.pl", "uk.Sky Sports Main Event"; "la." is Latin America.
  const epgCode = /\.([a-z]{2})$/i.exec(epgId || '')?.[1] ?? /^((?!la\.)[a-z]{2})\./i.exec(epgId || '')?.[1];
  if (regions.length === 0 && epgCode) {
    const c = epgCode.toLowerCase() === 'pl' ? 'pl' : code(epgCode);
    if (c) regions.push(c);
  }

  const base = stationSpelling(words.join(' ').replace(/\bmain events\b/, 'main event'), regions[0], [...tags, ...tail, head?.[1].toLowerCase() ?? ''].some((t) => UHD_TAGS.has(t)));
  if (kind === 'live' && !base) kind = 'placeholder';
  const dates = parseDates(name || '');
  if (kind === 'live') {
    if (VOD_CATEGORY.test(foldedCategory) || VOD_NAME.test(base)) kind = 'vod';
    else if (EVENT_CATEGORY.test(foldedCategory) || dates.length > 0) kind = 'event';
  }

  let resolution: number | undefined;
  let adjust = 0;
  for (const t of [...tags, ...tail]) {
    if (t in QUALITY_WORDS) resolution = Math.max(resolution ?? -Infinity, QUALITY_WORDS[t]);
    if (t in QUALITY_ADJUST) adjust += QUALITY_ADJUST[t];
  }
  return { base, regions, kind, quality: (resolution ?? 2) + adjust, dates };
}

/** True when the name carries no date, or a date within a day of the kick-off. */
export function datesFitKickoff(dates: ChannelLabel['dates'], kickoff: number): boolean {
  if (dates.length === 0) return true;
  const ko = new Date(kickoff);
  return dates.some((d) => {
    for (const year of d.year ? [d.year] : [ko.getUTCFullYear() - 1, ko.getUTCFullYear(), ko.getUTCFullYear() + 1]) {
      const t = Date.UTC(year, d.month - 1, d.day, 12);
      if (Math.abs(t - kickoff) <= 36 * 60 * 60 * 1000) return true;
    }
    return false;
  });
}

// English-speaking countries; Canada is English unless the category or name says French.
const ENGLISH = new Set(['gb', 'us', 'ie', 'au', 'nz', 'za', 'jm', 'tt']);
// Spanish-language US networks and feeds ("Universo", "TUDN", "beIN Sports en Español", "US| Vista LATIN UNIVISION").
// Also TyC Sports, GolTV and "Yes Network Latin".
const SPANISH_NAME = /\b(universo|teleuniverso|telemundo|tudn|univision\d*|unimas|galavision|deportes|espanol|spanish|latin|latino|vix|tyc|gol tv|goltv)\b/;
const SPANISH_CATEGORY = /\b(latin|latino|telemundo|univision|unimas)\b/;
const FRENCH_CANADA = /\b(fr|french|francais|quebec|rds|tva|ici|noovo|canal d)\b/;
const HINDI = /\b(hindi|zee)\b/;
const SPOKEN_CODES: Record<string, string> = {
  tamil: 'ta', telugu: 'te', telegu: 'te', malayalam: 'ml', kannada: 'kn', marathi: 'mr', gujarati: 'gu', punjabi: 'pa', bengali: 'bn', bangla: 'bn', sinhala: 'si', urdu: 'ur',
};
const SPOKEN = new RegExp(`\\b(${Object.keys(SPOKEN_CODES).join('|')})\\b`);
const SPOKEN_LANGUAGES = new Set(Object.values(SPOKEN_CODES));
// SuperSport Máximo is SuperSport's Portuguese feed for Angola and Mozambique.
const PORTUGUESE_NAME = /\bsuper ?sports? maximo\b/;
const SUPERSPORT = /\bsuper ?sports?\b/;
// English feeds whatever the country label says: beIN "ENGLISH", SuperSport, StarHub Hub Premier, Caribbean networks.
const ENGLISH_NAME = /\b(english|supersports?|hub premier|hub sports|sportsmax|flow sports|espn caribbean|willow)\b/;
const ENGLISH_CATEGORY = /\b(english|en)$/;

let regionNames: Intl.DisplayNames | null | undefined;
// "RK:" (Roku) or "NY:" in a US category is a service or state, not a country.
function isCountryCode(code: string): boolean {
  if (regionNames === undefined) {
    try {
      regionNames = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
    } catch {
      regionNames = null;
    }
  }
  try {
    return !regionNames || Boolean(regionNames.of(code.toUpperCase()));
  } catch {
    return false;
  }
}

/** Likely audio language: "no", "sv", "da", "en", "es", "fr", another country code, or undefined. */
export function channelLanguage(label: ChannelLabel, categoryName?: string): string | undefined {
  const category = foldName((categoryName || '').replace(SUPERSCRIPT, ' '));
  const name = label.base;
  if (SPANISH_NAME.test(name) || SPANISH_CATEGORY.test(category)) return 'es';
  if (PORTUGUESE_NAME.test(name)) return 'pt';
  if (HINDI.test(name) || HINDI.test(category)) return 'hi';
  const spoken = SPOKEN.exec(category) ?? SPOKEN.exec(name);
  if (spoken) return SPOKEN_CODES[spoken[1]];
  // "LAT| Vista Mix": Latin America without a country is Spanish; Brazil has its own "BR|" lists.
  if (!label.regions[0] && /^lat\b/.test(category) && !/\bbra[sz]il\b/.test(category)) return 'es';
  const catRegion = categoryRegion(categoryName || '');
  let r = label.regions[0];
  if (r && catRegion && r !== catRegion && (ENGLISH.has(catRegion) || catRegion === 'ca') && !isCountryCode(r)) r = catRegion;
  if (r === 'ca' && (FRENCH_CANADA.test(category) || FRENCH_CANADA.test(name))) return 'fr';
  // Albania has its own SuperSport, in Albanian.
  const albanianSuperSport = r === 'al' && SUPERSPORT.test(name);
  if ((ENGLISH_NAME.test(name) && !albanianSuperSport) || ENGLISH_CATEGORY.test(category)) return 'en';
  if (!r) return undefined;
  if (r === 'no') return 'no';
  if (r === 'se') return 'sv';
  if (r === 'dk') return 'da';
  if (ENGLISH.has(r) || r === 'ca') return 'en';
  // "CR| CARIBBEAN WAVE" is the English-speaking Caribbean, not Costa Rica.
  if (r === 'cr' && /\bcaribbean\b/.test(category)) return 'en';
  return r;
}

export function languageGroup(language: string | undefined): LanguageGroup | undefined {
  if (language === 'no') return 'no';
  if (language === 'sv' || language === 'da' || language === NORDIC) return 'scandinavian';
  if (language === 'en') return 'en';
  return undefined;
}

/** Short tag shown next to a stream: NO, SE, DK, EN, ES, FR, NORDIC, or the country code, else the language. */
export function languageTag(language: string | undefined, region: string | undefined): string | undefined {
  if (language === 'no') return 'NO';
  if (language === 'sv') return 'SE';
  if (language === 'da') return 'DK';
  if (language === 'en') return 'EN';
  if (language === 'es' || language === 'fr' || language === NORDIC || SPOKEN_LANGUAGES.has(language ?? '')) return language!.toUpperCase();
  return region ? region.toUpperCase() : language?.toUpperCase();
}

// One station sold in several Nordic countries; no country, so it does not change the country order.
export const NORDIC = 'nordic';
const NORDIC_STATIONS = /^v sport plus\b/;
// Unambiguous public brands. "Sky Sport" (singular) is DE, IT and NZ, so it is not here.
const BRAND_REGIONS: [RegExp, string][] = [
  [/^sky sports (main event|premier league|football|f1|cricket|golf|action|arena|mix|news|racing|tennis|plus|ultra|uhd|\d)\b/, 'gb'],
  [/^tnt sports (\d|ultimate|box office)\b/, 'gb'],
];

export interface ChannelTag {
  language?: string;
  region?: string;
  /** How a missing country was filled in: from the station's other copies or a known brand. */
  inferred?: 'copies' | 'brand' | 'nordic';
}

// Copies of one station: same base, "tv2" and "tv 2" spelled one way. "Sport"/"Sports" stay apart (Sky DE vs UK).
export function copyKey(base: string): string {
  return base.replace(/^tv2\b/, 'tv 2');
}

/** Station (copyKey) -> the one country its tagged copies name, or null when they disagree. */
export type StationCountries = Map<string, string | null>;

export function addStationCountry(index: StationCountries, label: ChannelLabel): void {
  if (!label.base || !label.regions[0] || label.kind === 'separator' || label.kind === 'placeholder') return;
  const key = copyKey(label.base);
  const known = index.get(key);
  if (known === undefined) index.set(key, label.regions[0]);
  else if (known !== null && known !== label.regions[0]) index.set(key, null);
}

/** Country of an untagged channel from its station's other copies, else from a known brand. */
export function inferredRegion(label: ChannelLabel, index?: StationCountries): { region: string; inferred: 'copies' | 'brand' } | undefined {
  if (label.regions[0] || !label.base) return undefined;
  const fromCopies = index?.get(copyKey(label.base));
  if (fromCopies) return { region: fromCopies, inferred: 'copies' };
  const brand = BRAND_REGIONS.find(([re]) => re.test(label.base))?.[1];
  return brand ? { region: brand, inferred: 'brand' } : undefined;
}

/** Language and country of one channel; only a channel with neither gets an inferred one. */
export function channelTag(label: ChannelLabel, categoryName?: string, index?: StationCountries): ChannelTag {
  const language = channelLanguage(label, categoryName);
  if (language || label.regions[0]) return { language, region: label.regions[0] };
  const guess = inferredRegion(label, index);
  if (guess) return { language: channelLanguage({ ...label, regions: [guess.region] }, categoryName), region: guess.region, inferred: guess.inferred };
  if (NORDIC_STATIONS.test(label.base)) return { language: NORDIC, inferred: 'nordic' };
  return {};
}

// Language and country of each channel, with the station index built from the same list.
export function channelTags(items: { name: string; categoryName?: string; epgId?: string | null }[]): ChannelTag[] {
  const labels = items.map((i) => parseChannelLabel(i.name, i.categoryName, i.epgId));
  const index: StationCountries = new Map();
  for (const l of labels) addStationCountry(index, l);
  return labels.map((l, k) => channelTag(l, items[k].categoryName, index));
}

// Plain channels (probe ranking) in the chosen groups; all kept until their languages are known
// (languages null), so the list is never empty while loading. noneInLanguage asks for a hint.
export function channelsInLanguages<T extends { stream_id: string }>(
  channels: T[],
  languages: Map<string, { language?: string }> | null,
  groups: LanguageGroup[]
): { shown: T[]; noneInLanguage: boolean } {
  if (groups.length === 0 || !languages) return { shown: channels, noneInLanguage: false };
  const shown = channels.filter((c) => {
    const g = languageGroup(languages.get(c.stream_id)?.language);
    return g !== undefined && groups.includes(g);
  });
  return { shown, noneInLanguage: shown.length === 0 && channels.length > 0 };
}

// Keeps streams in the chosen groups, strongest evidence first (a US listing above a UK rights guess);
// no groups chosen keeps the top rows in country order (not the language reserve), unknown included.
export function filterByLanguage<T extends { language?: string; languageReserve?: boolean; matchScore?: number; matchReason?: string }>(items: T[], groups: LanguageGroup[]): T[] {
  if (groups.length === 0) return items.some((i) => i.languageReserve) ? items.filter((i) => !i.languageReserve) : items;
  const kept = items.filter((i) => {
    const g = languageGroup(i.language);
    return g !== undefined && groups.includes(g);
  });
  if (kept.every((i) => i.matchScore === undefined)) return kept;
  // Equal scores take turns by reason, so one big family (SuperSport) does not push the others past the cap.
  const seen = new Map<string, number>();
  const turn = new Map<T, number>();
  for (const i of kept) {
    const n = seen.get(i.matchReason ?? '') ?? 0;
    seen.set(i.matchReason ?? '', n + 1);
    turn.set(i, n);
  }
  return [...kept].sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0) || turn.get(a)! - turn.get(b)!);
}
