// This is a view filter. Category codes can mean something different in sports channel names.
import { parseCategoryIds } from '../utils/channelPath';

const hiddenByName = new Map<string, boolean>();
const englishRegions = new Set('gb uk us ca ie au nz za jm tt bs bb bz gy ag dm gd kn lc vc'.split(' '));
const selected = new Set(['en', 'no', 'sv', 'da']);
const topics = new Set(['tv', 'fm', 'hd', 'sd', 'am', 'dj', 'cd', 'cs']);
const nonCountries = new Set('ac cp dg ea eu ez ic qo ta un xa xb xk zz'.split(' '));
const ambiguousNames = new Set(['georgia', 'jersey', 'jordan', 'chad']);
const languageCodes = new Map([
  ['en', 'en'], ['no', 'no'], ['nb', 'no'], ['nn', 'no'], ['sv', 'sv'], ['se', 'sv'], ['da', 'da'], ['dk', 'da'],
]);

// ISO 639-1 languages, including languages that are not a country's default.
const languages = (
  'aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy ' +
  'da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ' +
  'ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky la lb lg li ln lo lt lu lv ' +
  'mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu ' +
  'rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ' +
  'ug uk ur uz ve vi vo wa wo xh yi yo za zh zu'
).split(' ');

function words(value: string): string {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function regionLanguage(code: string): string {
  if (englishRegions.has(code)) return 'en';
  if (code === 'se') return 'sv';
  if (code === 'dk') return 'da';
  return code === 'sv' ? 'es' : code;
}

const regions = new Set<string>();
const names = new Map<string, string>();
function indexNames(): void {
  const add = (label: string | undefined, language: string) => {
    if (!label) return;
    const name = words(label);
    if (name.length > 2 && !ambiguousNames.has(name)) names.set(name, language);
  };
  try {
    const countries = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' });
    const english = new Intl.DisplayNames('en', { type: 'language', fallback: 'none' });
    for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
      const iso = String.fromCharCode(a, b);
      const code = iso.toLowerCase();
      const label = countries.of(iso);
      if (!label || nonCountries.has(code)) continue;
      regions.add(code);
      const language = regionLanguage(code);
      add(label, language);
      const local = new Intl.Locale('und-' + iso).maximize().language;
      add(new Intl.DisplayNames(local, { type: 'region' }).of(iso), language);
    }
    for (const code of languages) {
      const language = code === 'nb' || code === 'nn' ? 'no' : code;
      add(english.of(code), language);
      add(new Intl.DisplayNames(code, { type: 'language' }).of(code), language);
    }
  } catch {
    // With limited locale data, keep the names available so far and the common aliases below.
  }
  for (const [language, aliases] of Object.entries({
    en: ['english', 'england', 'british', 'usa', 'scotland', 'wales', 'caribbean'],
    no: ['norsk', 'norge', 'noreg', 'bokmal', 'nynorsk', 'nordic', 'scandinavia'],
    sv: ['svenska', 'sverige'], da: ['dansk', 'danmark'],
    de: ['deutschland', 'germany'], tr: ['turkey', 'turkiye'], fr: ['france', 'quebec'],
    es: ['latino', 'telemundo', 'univision', 'unimas'], hi: ['zee', 'indian', 'bollywood', 'bhojpuri', 'odisha'],
    ku: ['kurd'], te: ['telegu'], bn: ['bangal', 'bangla'],
  })) for (const alias of aliases) add(alias, language);
}

const headPattern = /^\s*(?:[[(|]\s*)?([a-z]{2,4})(?=\s*(?:$|[\])|:»>•/+,;&_=–—-]))/i;
const otherScript = /[\p{Script=Arabic}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Hebrew}\p{Script=Thai}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u0900-\u0dff]/u;

export function categoryLanguage(name: string): string | undefined {
  if (!names.size) indexNames();
  const head = headPattern.exec(name)?.[1].toLowerCase();
  const label = ' ' + words(name) + ' ';
  // A feed can name a language more specifically than its country prefix.
  if (/\ben $/.test(label)) return 'en';
  const fields = name.toLowerCase().split(/[\[\]()|:»>•/+,;&_=–—-]+/).map((part) => part.trim()).filter(Boolean);
  for (const [i, field] of fields.entries()) {
    const language = languageCodes.get(field);
    if (language) return language;
    if (i > 0 && englishRegions.has(field)) return 'en';
  }
  if (head === 'ca' && /\b(fr|rds|tva|ici|noovo|canal d)\b/.test(label) && !/\benglish\b/.test(label)) return 'fr';
  let named: string | undefined;
  for (const [word, language] of names) {
    if (!label.includes(' ' + word + ' ')) continue;
    if (selected.has(language)) return language;
    named ??= language;
  }
  if (named) return named;
  if (otherScript.test(name) && !/\p{Script=Latin}/u.test(name.replace(/\b(?:u?hd|fhd|[48]k|sd)\b/gi, ''))) return 'und';
  if (!head || topics.has(head) || /^ hr horse racing\b/.test(label)) return undefined;
  if (head === 'ger') return 'de';
  if (head === 'alb') return 'al';
  if (head === 'fl' || head === 'fin') return 'fi';
  if (head === 'exyu') return 'sh';
  if (head === 'lat') return 'es';
  if (head === 'ku') return 'ku';
  if (head === 'uk') return 'en';
  return regions.has(head) ? regionLanguage(head) : undefined;
}

export function isOtherLanguageCategory(name: string | null | undefined): boolean {
  if (!name) return false;
  let hidden = hiddenByName.get(name);
  if (hidden === undefined) {
    const language = categoryLanguage(name);
    hidden = language !== undefined && !selected.has(language);
    hiddenByName.set(name, hidden);
  }
  return hidden;
}

/** Ids of the categories the filter hides. */
export function otherLanguageCategoryIds(categories: { category_id: string; category_name?: string | null }[]): Set<string> {
  const out = new Set<string>();
  for (const c of categories) if (isOtherLanguageCategory(c.category_name)) out.add(c.category_id);
  return out;
}

// Channels mostly share a handful of category_ids strings: parse each one once per hidden set.
const verdictsBySet = new WeakMap<Set<string>, Map<string, boolean>>();

/** A channel is hidden only when it has categories and every one of them is hidden. */
export function channelInHiddenCategories(categoryIds: unknown, hidden: Set<string>): boolean {
  if (hidden.size === 0 || !categoryIds) return false;
  const key = typeof categoryIds === 'string' ? categoryIds : null;
  let verdicts = verdictsBySet.get(hidden);
  if (key !== null) {
    const known = verdicts?.get(key);
    if (known !== undefined) return known;
  }
  const ids = parseCategoryIds(categoryIds as string | string[]);
  const verdict = ids.length > 0 && ids.every((id) => hidden.has(id));
  if (key !== null) {
    if (!verdicts) verdictsBySet.set(hidden, (verdicts = new Map()));
    verdicts.set(key, verdict);
  }
  return verdict;
}
