// Live TV "Hide 24/7": round-the-clock loop channels ("UK| 24/7 MOVIES", "24-7 Friends") leave the
// normal lists and get their own 24/7 entry in the sidebar. Favourites and search still find them.

import { parseCategoryIds } from '../utils/channelPath';
import { channelInHiddenCategories } from './languageCategories';

// "24" not after a digit, a separator (/ | \ - fraction slash, spaces around it), "7" not before a digit.
const RE_247 = /(?:^|[^0-9])24\s*[/|\\\-⁄∕]\s*7(?![0-9])/;
const NON_ASCII = /[^\x00-\x7f]/;

/** True when a channel or category name says 24/7 ("24/7", "24-7", "24|7", "²⁴/⁷", "24 / 7"). */
export function is247Name(name: string | null | undefined): boolean {
  if (!name) return false;
  if (RE_247.test(name)) return true;
  // Superscript and full-width digits ("²⁴/⁷", "２４／７") fold to ASCII under NFKC.
  return NON_ASCII.test(name) && RE_247.test(name.normalize('NFKC'));
}

const categoryVerdicts = new Map<string, boolean>();

/** Cached is247Name for category names (a few thousand, asked many times). */
export function is247Category(name: string | null | undefined): boolean {
  if (!name) return false;
  let verdict = categoryVerdicts.get(name);
  if (verdict === undefined) {
    verdict = is247Name(name);
    categoryVerdicts.set(name, verdict);
  }
  return verdict;
}

/** Ids of the 24/7 categories. */
export function categoryIds247(categories: { category_id: string; category_name?: string | null }[]): Set<string> {
  const out = new Set<string>();
  for (const c of categories) if (is247Category(c.category_name)) out.add(c.category_id);
  return out;
}

/** 24/7 tab candidates: "24"-ish names plus members of the 24/7 categories (param: JSON array of ids). isIn247Tab decides. */
export const SQL_247_CANDIDATES = `SELECT c.* FROM channels c
  WHERE (c.enabled IS NULL OR c.enabled NOT IN (0, '0', 'false'))
    AND (c.name LIKE '%24%' OR c.name LIKE '%²⁴%' OR c.name LIKE '%２４%'
      OR c.stream_id IN (SELECT cc.stream_id FROM channel_categories cc
                         WHERE cc.category_id IN (SELECT value FROM json_each(?))))`;

type CategoryLike = {category_id: string; category_name?: string | null };

/** Sidebar split: 24/7 categories leave the source groups and form the 24/7 tab (language filter applied to both). */
export function splitCategories247<C extends CategoryLike, G extends { categories: C[] }>(
  groups: G[],
  hide247: boolean,
  isOtherLanguage: (name: string | null | undefined) => boolean
): { groups: G[]; tab: C[] } {
  const tab: C[] = [];
  const out = groups.map((g) => ({
    ...g,
    categories: g.categories.filter((c) => {
      if (isOtherLanguage(c.category_name)) return false;
      if (hide247 && is247Category(c.category_name)) {
        tab.push(c);
        return false;
      }
      return true;
    }),
  }));
  return { groups: out, tab };
}

type ChannelLike = {name?: string | null; category_ids?: unknown };

/** Hidden from All Channels: a 24/7 name, or every category of the channel is a 24/7 category. */
export function isHidden247(channel: ChannelLike, ids247: Set<string>): boolean {
  return is247Name(channel.name) || channelInHiddenCategories(channel.category_ids, ids247);
}

/** In the 24/7 tab: a 24/7 name, or any category of the channel is a 24/7 category. */
export function isIn247Tab(channel: ChannelLike, ids247: Set<string>): boolean {
  if (is247Name(channel.name)) return true;
  if (ids247.size === 0 || !channel.category_ids) return false;
  return parseCategoryIds(channel.category_ids as string | string[]).some((id) => ids247.has(id));
}
