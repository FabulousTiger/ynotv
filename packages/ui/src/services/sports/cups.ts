// Soccer cups and the one-time migration that enables them for existing settings.
// Slugs checked against the ESPN scoreboard on 2026-12-23 (all HTTP 200). Left out:
// por.liga_cup (HTTP 400) and mex.copa_mx (ended 2020).

import { SPORT_CONFIG } from './config';

export interface CupLeague {
  id: string;
  name: string;
  sport: string;
  category: string;
}

/** Cup league ids grouped by the country prefix of the league they belong with. */
export const CUPS_BY_COUNTRY: Record<string, string[]> = {
  eng: ['soccer-eng.fa', 'soccer-eng.league_cup', 'soccer-eng.charity'],
  esp: ['soccer-esp.copa_del_rey', 'soccer-esp.super_cup'],
  ita: ['soccer-ita.coppa_italia', 'soccer-ita.super_cup'],
  ger: ['soccer-ger.dfb_pokal', 'soccer-ger.super_cup'],
  fra: ['soccer-fra.coupe_de_france', 'soccer-fra.super_cup'],
  ned: ['soccer-ned.cup', 'soccer-ned.supercup'],
  por: ['soccer-por.taca.portugal'],
  usa: ['soccer-usa.open', 'soccer-concacaf.leagues.cup'],
};

/** Club competitions that involve teams from every European league. */
export const EUROPEAN_CLUB_CUPS = [
  'soccer-uefa.champions',
  'soccer-uefa.europa',
  'soccer-uefa.europa.conf',
  'soccer-uefa.super_cup',
  'soccer-fifa.cwc',
];

const EUROPEAN_COUNTRIES = new Set(['eng', 'esp', 'ita', 'ger', 'fra', 'ned', 'por']);

/** Leagues added by this change, in display order (for the settings list). */
export const NEW_CUP_LEAGUE_IDS: string[] = [
  ...CUPS_BY_COUNTRY.eng,
  'soccer-uefa.super_cup',
  'soccer-fifa.cwc',
  ...CUPS_BY_COUNTRY.esp,
  ...CUPS_BY_COUNTRY.ita,
  ...CUPS_BY_COUNTRY.ger,
  ...CUPS_BY_COUNTRY.fra,
  ...CUPS_BY_COUNTRY.ned,
  ...CUPS_BY_COUNTRY.por,
  ...CUPS_BY_COUNTRY.usa,
];

export const CUP_LEAGUES: CupLeague[] = NEW_CUP_LEAGUE_IDS.map((id) => {
  const c = SPORT_CONFIG[id];
  return { id, name: c.name, sport: c.sport, category: c.category };
});

const ALL_CUP_IDS = new Set([...NEW_CUP_LEAGUE_IDS, ...EUROPEAN_CLUB_CUPS]);
const NEW_CUP_SET = new Set(NEW_CUP_LEAGUE_IDS);

export function isCupLeague(leagueId: string): boolean {
  return ALL_CUP_IDS.has(leagueId);
}

/** "soccer-eng.1" -> "eng"; non-soccer ids -> null. */
export function soccerCountryOf(leagueId: string | undefined): string | null {
  const m = /^soccer-([a-z]+)\./.exec(leagueId?.trim().toLowerCase() || '');
  return m ? m[1] : null;
}

/** Adds the cups belonging to the user's soccer leagues and favourite teams' leagues. Pure. */
export function addCupsForEnabledLeagues(enabled: string[], favoriteLeagueIds: string[] = []): string[] {
  const countries = new Set<string>();
  for (const id of [...enabled, ...favoriteLeagueIds]) {
    const country = soccerCountryOf(id);
    if (country && !ALL_CUP_IDS.has(id)) countries.add(country);
  }
  const additions: string[] = [];
  for (const country of countries) {
    for (const cup of CUPS_BY_COUNTRY[country] || []) additions.push(cup);
    if (EUROPEAN_COUNTRIES.has(country)) additions.push(...EUROPEAN_CLUB_CUPS);
  }
  const existing = new Set(enabled);
  // Only cups new in this release: the UEFA leagues existed before, so one missing from the list was turned off.
  const fresh = [...new Set(additions)].filter((id) => NEW_CUP_SET.has(id) && !existing.has(id));
  return fresh.length > 0 ? [...enabled, ...fresh] : enabled;
}

export const CUPS_MIGRATION_PREF = 'sports_cups_added_v1';
