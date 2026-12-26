// Live TV "English and Scandinavian only": which provider categories to hide. A category is hidden
// when its name says a language outside English, Norwegian, Swedish and Danish; unknown stays.
// Reuses the sports language reading (services/sports/channelLabels.ts). Cached by name.

import { channelLanguage, languageGroup, parseChannelLabel } from './sports/channelLabels';
import { parseCategoryIds } from '../utils/channelPath';

const hiddenByName = new Map<string, boolean>();

// Category heads the channel reading leaves out ("PL" is Premier League in names, Poland here).
const HEAD_LANGUAGE: Record<string, string> = { pl: 'pl', exyu: 'sh' };
// South Asian language and country words in "ASIA| Cinema TAMIL"-style categories.
const SOUTH_ASIAN = /\b(tamil|telugu|telegu|kannada|malayalam|punjabi|bengali|bangal|bangla|bangladesh|marathi|gujarati|bhojpuri|odisha|sinhala|nepal|pakistan|urdu|india|indian|bollywood)\b/i;
const KURDISH = /\bkurd(ish)?\b/i;
// Heads that are topics in typical provider labels, not the country they spell: "HR| Horse Racing Finals", "CS| WINTER SPECIALS".
const TOPIC_HEAD = /^\s*(HR\s*\|\s*HORSE RACING|CS\s*\|)/i;

let regionNames: Intl.DisplayNames | null | undefined;
// "TS| TENNIS", "WT| GLOBAL CRICKET", "RX| Vista RELAX": a topic code, not a country.
function isCountry(code: string): boolean {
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

/** Language a category name says ("UK| Vista SPORTS" -> "en", "AR| Arena World" -> "ar"), or undefined. */
export function categoryLanguage(name: string): string | undefined {
  const head = /^\s*([A-Za-z]{2,4})\s*\|/.exec(name)?.[1].toLowerCase();
  if (head && HEAD_LANGUAGE[head]) return HEAD_LANGUAGE[head];
  if (TOPIC_HEAD.test(name)) return undefined;
  if (SOUTH_ASIAN.test(name)) return 'hi';
  if (KURDISH.test(name)) return 'ku';
  const language = channelLanguage(parseChannelLabel('x', name), name);
  if (language && language.length === 2 && language === head && !isCountry(language)) return undefined;
  return language;
}

export function isOtherLanguageCategory(name: string | null | undefined): boolean {
  if (!name) return false;
  let hidden = hiddenByName.get(name);
  if (hidden === undefined) {
    const language = categoryLanguage(name);
    hidden = language !== undefined && languageGroup(language) === undefined;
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
