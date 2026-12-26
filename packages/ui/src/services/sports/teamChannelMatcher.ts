/* moved to COMMENTS.md (was line 1) */

import { db } from '../../db';
import type { StoredChannel } from '../../db';
import type { SportsTeam } from '@ynotv/core';
import { buildSearchQueryClauses, getSearchVariants, normalizeText } from '../../utils/searchNormalization';
import type { LeagueAutoLinkConfig } from '../../stores/leagueAutoLinkConfigStore';

export function parseCategoryIds(raw: string | string[] | number[] | undefined): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map(String);
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map(String);
    if (typeof parsed === 'string' || typeof parsed === 'number') return [String(parsed)];
  } catch {
    if (typeof raw === 'string') return raw.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return [String(raw)];
}

export { normalizeText };

/* moved to COMMENTS.md (was line 30) */
export const TEAM_CITY_PREFIXES: string[] = [
  'San Francisco', 'Golden State', 'New England', 'Tampa Bay', 'Green Bay',
  'Kansas City', 'Oklahoma City', 'New York City', 'New York', 'New Orleans', 'Los Angeles',
  'San Antonio', 'San Diego', 'San Jose', 'North Carolina', 'South Carolina',
  'West Virginia', 'Saint Louis', 'St. Louis', 'St Louis', 'Salt Lake City', 'Salt Lake',
  'Saint Paul', 'St. Paul', 'St Paul', 'Las Vegas', 'Fort Worth', 'St. Petersburg',
  'Real Madrid', 'Atletico Madrid', 'Paris Saint-Germain', 'Bayern Munich',
  'Borussia Dortmund', 'Inter Milan', 'AC Milan', 'Aston Villa', 'West Ham',
  'Crystal Palace', 'Wolverhampton Wanderers',
  'Arizona', 'Atlanta', 'Austin', 'Baltimore', 'Boston', 'Buffalo', 'Carolina',
  'Charlotte', 'Chicago', 'Cincinnati', 'Cleveland', 'Dallas', 'Denver',
  'Detroit', 'Houston', 'Indianapolis', 'Indiana', 'Jacksonville', 'Miami',
  'Milwaukee', 'Minnesota', 'Memphis', 'Nashville', 'Oakland', 'Orlando',
  'Philadelphia', 'Phoenix', 'Pittsburgh', 'Portland', 'Sacramento',
  'Seattle', 'Tennessee', 'Texas', 'Toronto', 'Utah', 'Vancouver',
  'Washington', 'Montreal', 'Calgary', 'Edmonton', 'Ottawa', 'Winnipeg',
  'Vegas', 'Columbus', 'Anaheim', 'Colorado', 'Florida',
  'Flamengo', 'Palmeiras', 'Corinthians', 'Santos', 'Sao Paulo',
  'Gremio', 'Internacional',
  'Manchester', 'Tottenham', 'Blackburn', 'Blackpool',
  'Newcastle', 'Swindon', 'Coventry', 'Luton', 'Cambridge',
  'Rangers', 'Celtic', 'Aberdeen', 'Hibernian', 'Hearts',
  'Arsenal', 'Chelsea', 'Liverpool', 'Everton', 'Fulham', 'Brentford', 'Brighton',
  'Bournemouth', 'Burnley', 'Southampton', 'Leicester', 'Leeds', 'Watford', 'Norwich',
  'Juventus', 'Napoli', 'Roma', 'Lazio', 'Fiorentina', 'Atalanta', 'Bologna', 'Torino',
  'Barcelona', 'Sevilla', 'Valencia', 'Villarreal', 'Betis', 'Sociedad', 'Bilbao',
  'Monaco', 'Lyon', 'Marseille', 'Lille', 'Nice', 'Rennes', 'Lens',
  'Leipzig', 'Leverkusen', 'Frankfurt', 'Stuttgart', 'Wolfsburg', 'Freiburg', 'Hoffenheim',
  'Gold Coast', 'Port Adelaide', 'West Coast', 'North Melbourne', 'Greater Western Sydney', 'St Kilda',
  'Adelaide', 'Brisbane', 'Fremantle', 'Geelong', 'Hawthorn', 'Collingwood', 'Essendon', 'Richmond', 'Sydney', 'Carlton',
];

TEAM_CITY_PREFIXES.sort((a, b) => b.length - a.length);

const SOCCER_PREFIXES = [
  'Sporting', 'Real', 'Inter', 'FC', 'CF', 'SC', 'AC', 'AS', 'AFC', 'SS', 'BSC', 'US',
  'Borussia', 'Bayern', 'Atletico', 'Athletic', 'Club', 'CD', 'Racing', 'Deportivo',
  'Dynamo', 'Dinamo', 'Lokomotiv', 'CSKA', 'Red Bull', 'Red Bulls', 'United', 'City',
];

export interface TeamSearchTerms {
  fullName: string;
  city: string;
  nickname: string;
  coreTerms: string[];
}

export function extractTeamSearchTerms(name: string): TeamSearchTerms {
  const trimmed = name.replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();
  let city = '';
  let nickname = '';

  // 1. Check if name starts with a known city prefix
  for (const c of TEAM_CITY_PREFIXES) {
    if (trimmed.toLowerCase().startsWith(c.toLowerCase() + ' ')) {
      city = c;
      nickname = trimmed.slice(c.length).trim();
      break;
    } else if (trimmed.toLowerCase() === c.toLowerCase()) {
      city = c;
      nickname = '';
      break;
    }
  }

  // 2. If no city prefix matched, check if it starts with a soccer club prefix (e.g. "Sporting Kansas City", "Real Salt Lake")
  if (!city) {
    for (const prefix of SOCCER_PREFIXES) {
      if (trimmed.toLowerCase().startsWith(prefix.toLowerCase() + ' ')) {
        const afterPrefix = trimmed.slice(prefix.length).trim();
        for (const c of TEAM_CITY_PREFIXES) {
          if (afterPrefix.toLowerCase().startsWith(c.toLowerCase())) {
            city = c;
            const afterCity = afterPrefix.slice(c.length).trim();
            nickname = [prefix, afterCity].filter(Boolean).join(' ');
            break;
          }
        }
        if (city) break;
      }
    }
  }

  // 3. Fallback to standard splitTeamName
  if (!city) {
    const split = splitTeamName(trimmed);
    city = split.city;
    nickname = split.nickname;
  }

  // Clean generic suffixes like "FC", "CF", "SC" from nickname if needed
  const cleanNickname = nickname.replace(/\b(FC|CF|SC)\b/gi, '').trim();

  // Core distinct terms: words from city and nickname >= 3 chars (excluding generic words)
  const genericWords = new Set(['fc', 'cf', 'sc', 'the', 'club', 'united', 'city']);
  const coreTerms: string[] = [];
  for (const w of trimmed.split(/\s+/)) {
    const lower = w.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (lower.length >= 3 && !genericWords.has(lower)) {
      coreTerms.push(w);
    }
  }

  return {
    fullName: trimmed,
    city: city.trim(),
    nickname: (cleanNickname || nickname).trim(),
    coreTerms,
  };
}

export function stripCityPrefix(name: string): string {
  const trimmed = name.trim();
  for (const city of TEAM_CITY_PREFIXES) {
    if (trimmed.toLowerCase().startsWith(city.toLowerCase() + ' ')) {
      const nickname = trimmed.slice(city.length).trim();
      if (nickname.length > 0) return nickname;
    }
  }
  return trimmed;
}

export function splitTeamName(name: string): { city: string; nickname: string } {
  const trimmed = name.trim();
  for (const city of TEAM_CITY_PREFIXES) {
    if (trimmed.toLowerCase().startsWith(city.toLowerCase() + ' ')) {
      const nickname = trimmed.slice(city.length).trim();
      if (nickname.length > 0) return { city, nickname };
    }
  }
  const lastSpace = trimmed.lastIndexOf(' ');
  if (lastSpace > 0) {
    return {
      city: trimmed.slice(0, lastSpace),
      nickname: trimmed.slice(lastSpace + 1),
    };
  }
  return { city: '', nickname: trimmed };
}

const NCAA_LEAGUE_IDS = new Set([
  'mens-college-basketball',
  'womens-college-basketball',
  'college-football',
  'college-baseball',
  'college-softball',
]);

const COLLEGE_SCHOOL_PREFIXES = [
  'North Carolina', 'South Carolina', 'Florida State', 'Ohio State', 'Penn State',
  'Michigan State', 'Oklahoma State', 'Oregon State', 'Washington State', 'Kansas State',
  'Arizona State', 'Colorado State', 'San Diego State', 'San Jose State', 'Fresno State',
  'Boise State', 'Utah State', 'New Mexico State', 'Texas A&M', 'Texas Tech',
  'Notre Dame', 'Ole Miss', 'Wake Forest', 'Boston College', 'Georgia Tech',
  'Virginia Tech', 'West Virginia', 'East Carolina', 'Western Kentucky', 'Southern Miss',
  'Alabama', 'Georgia', 'Michigan', 'Ohio', 'Texas', 'Florida', 'Tennessee', 'LSU',
  'Auburn', 'Clemson', 'Oklahoma', 'Oregon', 'Washington', 'Utah', 'USC', 'UCLA',
  'Miami', 'Kentucky', 'Arkansas', 'Missouri', 'Wisconsin', 'Iowa', 'Nebraska',
  'Minnesota', 'Indiana', 'Illinois', 'Purdue', 'Stanford', 'California', 'Colorado',
  'Arizona', 'Baylor', 'TCU', 'BYU', 'Houston', 'Cincinnati', 'UCF', 'Memphis',
];
COLLEGE_SCHOOL_PREFIXES.sort((a, b) => b.length - a.length);

function stripMascotForCollege(name: string): string {
  let cleaned = name.replace(/\([^)]*\)/g, '').replace(/\s{2,}/g, ' ').trim();
  for (const school of COLLEGE_SCHOOL_PREFIXES) {
    if (cleaned.toLowerCase().startsWith(school.toLowerCase() + ' ') || cleaned.toLowerCase() === school.toLowerCase()) {
      return school;
    }
  }
  const words = cleaned.split(/\s+/);
  if (words.length <= 1) return cleaned;
  return words.slice(0, -1).join(' ');
}

export const INDIVIDUAL_SPORT_LEAGUES = new Set(['ufc', 'f1', 'nascar', 'indycar', 'pga', 'lpga', 'atp', 'wta']);

export function buildTeamSearchQueries(
  homeTeam: string,
  awayTeam: string,
  leagueId?: string,
  eventTitle?: string
): string[] {
  if (leagueId && INDIVIDUAL_SPORT_LEAGUES.has(leagueId) && eventTitle) {
    return [eventTitle.trim()];
  }

  if (leagueId && NCAA_LEAGUE_IDS.has(leagueId)) {
    const collegeHome = stripMascotForCollege(homeTeam);
    const collegeAway = stripMascotForCollege(awayTeam);
    const queries = [
      `${collegeHome} ${collegeAway}`.trim(),
      `${collegeAway} ${collegeHome}`.trim(),
      `${homeTeam} ${awayTeam}`.trim(),
    ];
    return Array.from(new Set(queries.filter((q) => q.length > 0)));
  }

  const homeTerms = extractTeamSearchTerms(homeTeam);
  const awayTerms = extractTeamSearchTerms(awayTeam);

  const candidateQueries: string[] = [];

  // 1. City vs. City (e.g. "Atlanta Kansas City", "Kansas City Atlanta", "New England New York")
  if (homeTerms.city && awayTerms.city) {
    candidateQueries.push(`${homeTerms.city} ${awayTerms.city}`);
    candidateQueries.push(`${awayTerms.city} ${homeTerms.city}`);
  }

  // 2. Nicknames / Mascots (e.g. "Chiefs Ravens", "Sporting United", "Sounders Timbers")
  if (homeTerms.nickname && awayTerms.nickname) {
    candidateQueries.push(`${homeTerms.nickname} ${awayTerms.nickname}`);
    candidateQueries.push(`${awayTerms.nickname} ${homeTerms.nickname}`);
  }

  // 3. City + Nickname crosses (e.g. "Kansas City United", "Atlanta Sporting", "Chiefs Baltimore")
  if (homeTerms.city && awayTerms.nickname) {
    candidateQueries.push(`${homeTerms.city} ${awayTerms.nickname}`);
  }
  if (awayTerms.city && homeTerms.nickname) {
    candidateQueries.push(`${awayTerms.city} ${homeTerms.nickname}`);
  }

  // 4. Legacy stripCityPrefix fallback (preserves 100% of previous matching behavior)
  const legacyHome = stripCityPrefix(homeTeam);
  const legacyAway = stripCityPrefix(awayTeam);
  if (legacyHome && legacyAway) {
    candidateQueries.push(`${legacyHome} ${legacyAway}`);
    candidateQueries.push(`${legacyAway} ${legacyHome}`);
  }

  // 5. Cleaned core distinct terms
  if (homeTerms.coreTerms.length > 0 && awayTerms.coreTerms.length > 0) {
    candidateQueries.push(`${homeTerms.coreTerms.join(' ')} ${awayTerms.coreTerms.join(' ')}`);
  }

  // Deduplicate and clean queries
  const seen = new Set<string>();
  const results: string[] = [];
  for (const q of candidateQueries) {
    const cleaned = q.replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (cleaned.length >= 2 && !seen.has(cleaned.toLowerCase())) {
      seen.add(cleaned.toLowerCase());
      results.push(cleaned);
    }
  }

  return results.length > 0 ? results : [`${homeTeam} ${awayTeam}`.trim()];
}

export function buildTeamSearchQuery(
  homeTeam: string,
  awayTeam?: string,
  leagueId?: string,
  eventTitle?: string
): string {
  if (leagueId && INDIVIDUAL_SPORT_LEAGUES.has(leagueId) && eventTitle) {
    return eventTitle;
  }
  if (!awayTeam) {
    const terms = extractTeamSearchTerms(homeTeam);
    return terms.city || terms.nickname || stripCityPrefix(homeTeam);
  }
  if (leagueId && NCAA_LEAGUE_IDS.has(leagueId)) {
    return `${stripMascotForCollege(homeTeam)} ${stripMascotForCollege(awayTeam)}`;
  }

  const queries = buildTeamSearchQueries(homeTeam, awayTeam, leagueId, eventTitle);
  return queries[0] || `${stripCityPrefix(homeTeam)} ${stripCityPrefix(awayTeam)}`;
}

// ─── Scoring ────────────────────────────────────────────────────────────────

export interface TeamChannelCandidate {
  channel: StoredChannel;
  score: number; // 0..1
  reason: 'name' | 'alias' | 'nickname';
  matchedTerm: string;
  /** The club's own TV channel (LFC TV, MUTV, Chelsea TV): the best fixed link for a team. */
  clubChannel?: boolean;
}

export interface TeamLinkSuggestion {
  leagueId: string;
  team: SportsTeam;
  candidates: TeamChannelCandidate[];
  best: TeamChannelCandidate | null;
  autoAssign: boolean;
}

export interface LeagueMatchResult {
  leagueId: string;
  suggestions: TeamLinkSuggestion[];
  autoLinked: TeamLinkSuggestion[];
  reviewable: TeamLinkSuggestion[];
}

/* moved to COMMENTS.md (was line 331) */
export function channelTokens(text: string | null | undefined): string[] {
  // ø and æ have no decomposition, so they are folded by hand (Bodø/Brøndby match BODO/BRONDBY).
  return rawTokens(text).map((t) => t.replace(/ø/g, 'o').replace(/æ/g, 'ae'));
}

/** channelTokens without the ø/æ folding, for LIKE terms that must still find names written with ø. */
function rawTokens(text: string | null | undefined): string[] {
  if (!text) return [];
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .split(/[^\p{L}\p{N}+]+/u)
    .filter(Boolean);
}

/** Drops a short provider/country tag such as "UK:", "VIP:", "AT&T:" or "NO|". */
function stripProviderPrefix(name: string): string {
  return name.replace(/^[^:|]{1,12}[:|]\s*/, '');
}

/** Words that say nothing about which team a channel is for (quality, feed and league tags). */
const NEUTRAL_CHANNEL_WORDS = new Set([
  'hd', 'fhd', 'uhd', 'sd', 'hq', '4k', '8k', 'raw', 'hevc', 'h264', 'h265', 'fps', '50fps', '60fps',
  'vip', 'plus', 'backup', 'alt', 'multi', 'audio', 'dolby', 'live', 'feed', 'stream', 'official',
  'channel', 'network', 'tv', 'ppv', 'sport', 'sports', 'football', 'soccer',
  'epl', 'premier', 'league', 'champ', 'championship', 'spfl', 'efl', 'mls', 'nba', 'nfl', 'nhl', 'mlb', 'wnba', 'ncaa',
]);

/** League tags in a channel name that mark it as a team/sports channel. */
const LEAGUE_TAGS = new Set([
  'epl', 'premier', 'champ', 'championship', 'spfl', 'efl', 'l1', 'l2', 'mls', 'nba', 'nfl', 'nhl', 'mlb', 'wnba', 'ppv',
]);

const SPORTY_CATEGORY = /sport|football|soccer|futbol|ppv|epl|premier|league|liga|calcio|desporto|nba|nfl|nhl|mlb/i;

/** Categories whose channels are never a team's live channel (24/7 loops, films, series, radio...). */
const EXCLUDED_CATEGORY = /24\s*\/\s*7|movie|film|cinema|kino|series|serie|netflix|vod|kids|cartoon|reality|radio|music|muzik|documentar|entertainment/i;

function isNeutralWord(word: string): boolean {
  return word.length <= 2 || /^\d+$/.test(word) || NEUTRAL_CHANNEL_WORDS.has(word);
}

/** "##### UNITED KINGDOM #####" style rows are group separators, not channels. */
export function isSeparatorChannel(name: string): boolean {
  return /[#=*~]{3,}/.test(name) || !/\p{L}/u.test(name);
}

/* moved to COMMENTS.md (was line 378) */
export function isEventChannel(name: string): boolean {
  const n = name.normalize('NFKD').toLowerCase();
  return (
    /\p{L}\s+(?:v|vs|vs\.|versus|x|@)\s+\p{L}/u.test(n) ||
    /(^|\D)\d{1,2}[:.]\d{2}(\D|$)/.test(n) ||
    /\d{4}-\d{2}-\d{2}/.test(n) ||
    /\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/.test(n)
  );
}

/** True when the channel can never be a fixed team link (separator, event, 24/7, film/series, radio). */
export function isExcludedTeamChannel(name: string, categoryText = ''): boolean {
  if (isSeparatorChannel(name) || isEventChannel(name)) return true;
  if (/24\s*\/\s*7/.test(name) || /\bradio\b/i.test(name)) return true;
  return EXCLUDED_CATEGORY.test(categoryText);
}

/** Club TV channels whose names do not contain the club name. Keys are normalized team names. */
const CLUB_CHANNEL_ALIASES: Record<string, string[]> = {
  liverpool: ['lfc tv', 'lfctv'],
  'manchester united': ['mutv'],
  'manchester city': ['city+', 'man city tv'],
  'tottenham hotspur': ['spurs tv'],
  'wolverhampton wanderers': ['wolves tv'],
  barcelona: ['barca tv'],
  internazionale: ['inter tv'],
  'inter milan': ['inter tv'],
  'ac milan': ['milan tv'],
  'paris saint germain': ['psg tv'],
  'borussia dortmund': ['bvb tv'],
  'bayern munich': ['fc bayern tv'],
};

/** Trailing club words that can be dropped to get the short form a provider uses ("EPL LEEDS"). */
const CLUB_SUFFIXES = new Set(['united', 'utd', 'city', 'town', 'county', 'hotspur', 'albion', 'wanderers', 'rovers', 'athletic', 'fc', 'afc']);

/** Legal-form words before or after a club name ("AFC Bournemouth", "FK Bodø/Glimt", "Molde FK"). */
const CLUB_FORM_WORDS = new Set(['fc', 'afc', 'cf', 'sc', 'fk', 'bk', 'sk', 'ik', 'il', 'if']);

/** Places with more than one club, so the place alone never identifies a team. */
const SHARED_CLUB_PLACES = new Set(['manchester', 'sheffield', 'bristol', 'nottingham', 'milan', 'madrid', 'london', 'glasgow', 'seville', 'lisbon', 'rome', 'turin']);

/** Words that are never a team nickname on their own ("City", "United"...). */
const GENERIC_NICKNAMES = new Set([...CLUB_SUFFIXES, 'real', 'sporting', 'inter', 'club', 'the', 'sc', 'cf']);

type VariantKind = 'club' | 'full' | 'short' | 'core' | 'nickname';

interface TeamVariant {
  tokens: string[];
  kind: VariantKind;
}

function teamTokenSet(team: SportsTeam): Set<string> {
  return new Set([...channelTokens(team.name), ...channelTokens(team.shortName)]);
}

/** All the ways a provider may name this team's own channel, strongest first. */
export function teamNameVariants(team: SportsTeam, config?: LeagueAutoLinkConfig): TeamVariant[] {
  const mode = config?.matchMode || 'both';
  const out: TeamVariant[] = [];
  const seen = new Set<string>();
  const add = (tokens: string[], kind: VariantKind) => {
    if (tokens.length === 0) return;
    const key = tokens.join(' ');
    if (seen.has(key) || key.replace(/\s/g, '').length < 3) return;
    seen.add(key);
    out.push({ tokens, kind });
  };
  const withUtd = (tokens: string[]) => tokens.map((t) => (t === 'united' ? 'utd' : t));

  const full = channelTokens(team.name);
  const fullKey = full.join(' ');
  for (const alias of CLUB_CHANNEL_ALIASES[fullKey] || []) add(channelTokens(alias), 'club');

  add(full, 'full');
  add(withUtd(full), 'full');
  let trimmed = full;
  while (trimmed.length > 1 && CLUB_FORM_WORDS.has(trimmed[0])) trimmed = trimmed.slice(1);
  while (trimmed.length > 1 && CLUB_FORM_WORDS.has(trimmed[trimmed.length - 1])) trimmed = trimmed.slice(0, -1);
  add(trimmed, 'full');

  const short = channelTokens(team.shortName);
  const shortUsable = short.length > 1 || (short.length === 1 && short[0].length >= 4 && !GENERIC_NICKNAMES.has(short[0]));
  if (shortUsable && (mode !== 'full' || short.length > 1)) {
    add(short, 'short');
    add(withUtd(short), 'short');
  }
  if (mode === 'full') return out;

  let core = trimmed;
  while (core.length > 1 && CLUB_SUFFIXES.has(core[core.length - 1])) core = core.slice(0, -1);
  if (core.length < trimmed.length && !(core.length === 1 && SHARED_CLUB_PLACES.has(core[0]))) add(core, 'core');

  const nick = channelTokens(extractTeamSearchTerms(team.name).nickname);
  if (nick.length > 0 && nick.join(' ') !== fullKey && nick.every((t) => t.length >= 4 && !GENERIC_NICKNAMES.has(t))) {
    add(nick, 'nickname');
  }
  return out;
}

/** City/club words of other teams; seeing one next to our name means the channel is someone else's. */
const RIVAL_WORDS: string[][] = TEAM_CITY_PREFIXES.map((c) => channelTokens(c));

function namesRival(extras: string[], own: Set<string>): boolean {
  const extraSet = new Set(extras);
  return RIVAL_WORDS.some((words) => words.every((w) => extraSet.has(w) && !own.has(w)));
}

function indexOfTokens(hay: string[], needle: string[]): number {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

const KIND_SCORE: Record<VariantKind, number> = { club: 0.99, full: 0.97, short: 0.96, core: 0.95, nickname: 0.85 };

function scoreText(tokens: string[], own: Set<string>, variants: TeamVariant[], sporty: boolean): { score: number; variant: TeamVariant } | null {
  if (tokens.length === 0) return null;
  const leagueTagged = sporty || tokens.some((t) => LEAGUE_TAGS.has(t));
  let best: { score: number; variant: TeamVariant } | null = null;

  for (const v of variants) {
    const at = indexOfTokens(tokens, v.tokens);
    if (at === -1) continue;
    const rest = [...tokens.slice(0, at), ...tokens.slice(at + v.tokens.length)];
    const extras = rest.filter((t) => !isNeutralWord(t));
    if (namesRival(extras, own)) continue;

    const followedByTv = tokens[at + v.tokens.length] === 'tv' || tokens[at + v.tokens.length] === 'tv+';
    let kind = v.kind;
    if (followedByTv && kind !== 'nickname') kind = 'club';
    let score = KIND_SCORE[kind];
    // A lone place or nickname ("LEEDS", "CHIEFS") only counts as the team's channel in a sports context.
    const single = v.tokens.length === 1;
    if ((kind === 'core' || (single && kind !== 'club')) && !leagueTagged) score -= 0.1;

    if (single && extras.length > 0 && !leagueTagged) continue;
    if (extras.length === 1) score -= 0.15;
    else if (extras.length === 2) {
      if (single) continue;
      score -= 0.3;
    } else if (extras.length > 2) continue;

    if (!best || score > best.score) best = { score, variant: { ...v, kind } };
  }
  return best;
}

interface PreparedTeam {
  variants: TeamVariant[];
  own: Set<string>;
}

function prepareTeam(team: SportsTeam, config?: LeagueAutoLinkConfig): PreparedTeam {
  return { variants: teamNameVariants(team, config), own: teamTokenSet(team) };
}

export function scoreChannelForTeam(
  channel: StoredChannel,
  team: SportsTeam,
  config?: LeagueAutoLinkConfig,
  categoryText = ''
): TeamChannelCandidate | null {
  return scorePrepared(prepareChannel(channel, categoryText), prepareTeam(team, config));
}

/** The team-independent part of scoring a channel, worked out once per channel. */
interface PreparedChannel {
  channel: StoredChannel;
  excluded: boolean;
  sporty: boolean;
  nameTokens: string[];
  aliasTokens: string[] | null;
}

function prepareChannel(channel: StoredChannel, categoryText: string): PreparedChannel {
  const excluded = isExcludedTeamChannel(channel.name || '', categoryText);
  return {
    channel,
    excluded,
    sporty: SPORTY_CATEGORY.test(categoryText),
    nameTokens: excluded ? [] : channelTokens(stripProviderPrefix(channel.name || '')),
    aliasTokens: !excluded && channel.alias ? channelTokens(stripProviderPrefix(channel.alias)) : null,
  };
}

function scorePrepared(
  { channel, excluded, sporty, nameTokens, aliasTokens }: PreparedChannel,
  { variants, own }: PreparedTeam
): TeamChannelCandidate | null {
  if (excluded || variants.length === 0) return null;
  const byName = scoreText(nameTokens, own, variants, sporty);
  const byAlias = aliasTokens ? scoreText(aliasTokens, own, variants, sporty) : null;
  const hit = byAlias && (!byName || byAlias.score > byName.score) ? byAlias : byName;
  if (!hit) return null;

  const reason: TeamChannelCandidate['reason'] =
    hit.variant.kind === 'nickname' ? 'nickname' : hit === byAlias ? 'alias' : 'name';
  return {
    channel,
    score: Math.round(hit.score * 100) / 100,
    reason,
    matchedTerm: hit.variant.tokens.join(' '),
    clubChannel: hit.variant.kind === 'club',
  };
}

/** Only a near-certain team channel is linked without review. */
export const AUTO_LINK_MIN_SCORE = 0.95;

export function shouldAutoAssign(candidates: TeamChannelCandidate[]): boolean {
  const best = candidates[0];
  return !!best && best.score >= AUTO_LINK_MIN_SCORE;
}

function compareCandidates(a: TeamChannelCandidate, b: TeamChannelCandidate): number {
  return b.score - a.score || Number(!!b.clubChannel) - Number(!!a.clubChannel);
}

async function getEnabledSourceIds(): Promise<string[]> {
  try {
    const result = window.storage ? await window.storage.getSources() : { data: [] };
    return result.data?.filter((s: any) => s.enabled !== false).map((s: any) => s.id) || [];
  } catch {
    return [];
  }
}

export async function searchChannelsForLink(query: string, limit = 50): Promise<StoredChannel[]> {
  const term = query.trim();
  if (!term) return [];
  const enabledSourceIds = await getEnabledSourceIds();
  if (enabledSourceIds.length === 0) return [];

  const sourcePlaceholders = enabledSourceIds.map(() => '?').join(',');
  const nameClause = buildSearchQueryClauses('c.name', term);
  const aliasClause = buildSearchQueryClauses('c.alias', term);
  const streamIdClause = /^\d+$/.test(term) ? ' OR c.stream_id = ?' : '';
  const streamIdParams = /^\d+$/.test(term) ? [term] : [];

  const sql = `SELECT c.* FROM channels c WHERE (c.enabled IS NULL OR c.enabled != 0) AND c.source_id IN (${sourcePlaceholders}) AND (( ${nameClause.sql} ) OR ( ${aliasClause.sql} )${streamIdClause}) LIMIT ${limit}`;
  return db.query<StoredChannel>(sql, [...enabledSourceIds, ...nameClause.params, ...aliasClause.params, ...streamIdParams]);
}

export async function getTeamChannelSuggestions(
  team: SportsTeam,
  config?: LeagueAutoLinkConfig
): Promise<TeamChannelCandidate[]> {
  const enabledSourceIds = await getEnabledSourceIds();
  if (enabledSourceIds.length === 0) return [];
  const byTeam = await findCandidatesForTeams([team], enabledSourceIds, config, 50);
  return byTeam.get(team.id) || [];
}

/** LIKE terms that pre-filter channels for a team: the longest word of every name variant. */
function teamPrefilterTerms(team: SportsTeam, config?: LeagueAutoLinkConfig): string[] {
  const terms = new Set<string>();
  for (const v of teamNameVariants(team, config)) {
    const longest = [...v.tokens].sort((a, b) => b.length - a.length)[0];
    if (longest && longest.length >= 3) terms.add(longest);
  }
  for (const name of [team.name, team.shortName]) {
    for (const t of rawTokens(name)) if (/[øæ]/.test(t)) terms.add(t);
  }
  return [...terms];
}

/** The team's own accented spellings of each folded word ("sao" -> "são"): SQLite LIKE folds neither accents nor non-ASCII case. */
function accentedSpellings(team: SportsTeam): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const name of [team.name, team.shortName]) {
    for (const raw of (name || '').normalize('NFC').toLowerCase().split(/[^\p{L}\p{N}+]+/u)) {
      const folded = channelTokens(raw);
      if (folded.length !== 1 || folded[0] === raw) continue;
      if (!out.has(folded[0])) out.set(folded[0], new Set());
      out.get(folded[0])!.add(raw);
    }
  }
  return out;
}

/** LIKE terms for one folded word: its case and script variants plus those of the team's accented spellings. */
function likeTerms(word: string, accented: Map<string, Set<string>>): string[] {
  return [...new Set([word, ...(accented.get(word) ?? [])].flatMap(getSearchVariants))];
}

/** Build one OR-of-all-teams LIKE clause so a whole league can be matched in a single query. */
function buildUnionMatchClause(
  teams: SportsTeam[],
  config?: LeagueAutoLinkConfig
): { sql: string; params: string[] } {
  const termsByWord = new Map<string, Set<string>>();
  for (const team of teams) {
    const accented = accentedSpellings(team);
    for (const w of teamPrefilterTerms(team, config)) {
      if (!termsByWord.has(w)) termsByWord.set(w, new Set());
      for (const t of likeTerms(w, accented)) termsByWord.get(w)!.add(t);
    }
  }

  const clauses: string[] = [];
  const params: string[] = [];
  for (const terms of termsByWord.values()) {
    const variants = [...terms];
    clauses.push(`(${variants.map(() => 'c.name LIKE ?').join(' OR ')})`);
    for (const v of variants) params.push(`%${v}%`);
    clauses.push(`(${variants.map(() => 'c.alias LIKE ?').join(' OR ')})`);
    for (const v of variants) params.push(`%${v}%`);
  }

  if (clauses.length === 0) return { sql: '0', params: [] };
  return { sql: clauses.join(' OR '), params };
}

/** One team's clause: a channel must contain every word of a name variant ("MAN" and "UNITED", "MUTV"). */
function buildTeamMatchClause(team: SportsTeam, config?: LeagueAutoLinkConfig): { sql: string; params: string[] } {
  const clauses: string[] = [];
  const params: string[] = [];
  const accented = accentedSpellings(team);
  const like = (column: string, words: string[]) => {
    clauses.push(words.map((w) => `(${likeTerms(w, accented).map(() => `${column} LIKE ?`).join(' OR ')})`).join(' AND '));
    for (const w of words) for (const v of likeTerms(w, accented)) params.push(`%${v}%`);
  };
  const raw = [team.name, team.shortName].flatMap((name) => rawTokens(name).filter((t) => /[øæ]/.test(t)).map((t) => [t]));
  for (const words of [...teamNameVariants(team, config).map((v) => v.tokens), ...raw]) {
    like('c.name', words);
    like('c.alias', words);
  }
  if (clauses.length === 0) return { sql: '0', params: [] };
  return { sql: clauses.map((c) => `(${c})`).join(' OR '), params };
}

/** Category names by id for the given sources, so 24/7, film and radio groups can be skipped. */
async function loadCategoryNames(sourceIds: string[]): Promise<Map<string, string>> {
  try {
    const rows = await db.query<{ category_id: string | number; category_name: string }>(
      `SELECT category_id, category_name FROM categories WHERE source_id IN (${sourceIds.map(() => '?').join(',')})`,
      sourceIds
    );
    return new Map(rows.map((r) => [String(r.category_id), r.category_name || '']));
  } catch {
    return new Map();
  }
}

/** Fetch candidate channels for a set of teams in a single query, then score per team in JS. */
async function findCandidatesForTeams(
  teams: SportsTeam[],
  enabledSourceIds: string[],
  config?: LeagueAutoLinkConfig,
  perTeam = 8
): Promise<Map<string, TeamChannelCandidate[]>> {
  const result = new Map<string, TeamChannelCandidate[]>();

  let targetSourceIds = enabledSourceIds;
  if (config?.sourceIds && config.sourceIds.length > 0) {
    targetSourceIds = enabledSourceIds.filter((id) => config.sourceIds!.includes(id));
  }
  if (targetSourceIds.length === 0) {
    for (const t of teams) result.set(t.id, []);
    return result;
  }

  // One query for the whole league; when it hits the row cap a broad term may have crowded
  // other teams out, so each team gets its own query on all words of its names, paged past the cap.
  const leagueRows = teams.length > 1 ? await prefilterChannels(buildUnionMatchClause(teams, config), targetSourceIds, config) : [];
  const groups: [SportsTeam[], StoredChannel[]][] =
    teams.length === 1 || leagueRows.length >= PREFILTER_LIMIT
      ? await Promise.all(teams.map(async (t) => [[t], await prefilterChannels(buildTeamMatchClause(t, config), targetSourceIds, config, true)] as [SportsTeam[], StoredChannel[]]))
      : [[teams, leagueRows]];

  const categoryNames = groups.some(([, rows]) => rows.length > 0) ? await loadCategoryNames(targetSourceIds) : new Map<string, string>();
  // Scoring a league against a large lineup takes over a second, so it gives the UI a turn every batch.
  const yieldToUi = () => new Promise((r) => setTimeout(r, 0));
  let sinceYield = 0;
  for (const [groupTeams, rows] of groups) {
    await yieldToUi();
    const scored: PreparedChannel[] = [];
    for (const ch of rows) {
      if (++sinceYield >= SCORE_BATCH) {
        sinceYield = 0;
        await yieldToUi();
      }
      const ids = parseCategoryIds(ch.category_ids);
      if (config?.categoryIds?.length && !ids.some((id: string) => config.categoryIds!.includes(id))) continue;
      scored.push(prepareChannel(ch, ids.map((id) => categoryNames.get(id) || '').join(' | ')));
    }

    for (const team of groupTeams) {
      const prepared = prepareTeam(team, config);
      const candidates: TeamChannelCandidate[] = [];
      for (const ch of scored) {
        if (++sinceYield >= SCORE_BATCH) {
          sinceYield = 0;
          await yieldToUi();
        }
        const c = scorePrepared(ch, prepared);
        if (c) candidates.push(c);
      }
      candidates.sort(compareCandidates);
      result.set(team.id, candidates.slice(0, perTeam));
    }
  }

  return result;
}

const PREFILTER_LIMIT = 5000;
const PREFILTER_MAX_PAGES = 12;
const SCORE_BATCH = 2000;

/** Channels matching `match`, PREFILTER_LIMIT rows per page; `paged` reads on past the first page. */
async function prefilterChannels(
  match: { sql: string; params: string[] },
  targetSourceIds: string[],
  config?: LeagueAutoLinkConfig,
  paged = false
): Promise<StoredChannel[]> {
  if (match.sql === '0') return [];

  const sourcePlaceholders = targetSourceIds.map(() => '?').join(',');
  const byCategory = !!config?.categoryIds && config.categoryIds.length > 0;
  const sql = byCategory
    ? `SELECT DISTINCT c.* FROM channels c CROSS JOIN json_each(c.category_ids) AS cat
       WHERE (c.enabled IS NULL OR c.enabled != 0)
         AND c.source_id IN (${sourcePlaceholders})
         AND cat.value IN (${config!.categoryIds!.map(() => '?').join(',')})
         AND (${match.sql})`
    : `SELECT c.* FROM channels c
       WHERE (c.enabled IS NULL OR c.enabled != 0)
         AND c.source_id IN (${sourcePlaceholders})
         AND (${match.sql})`;
  const params = [...targetSourceIds, ...(byCategory ? config!.categoryIds! : []), ...match.params];
  if (!paged) return db.query<StoredChannel>(`${sql} LIMIT ${PREFILTER_LIMIT}`, params);
  // Pages continue after the last stream id (the table's primary key), so rows deleted meanwhile shift nothing.
  const out: StoredChannel[] = [];
  let after: string | null = null;
  for (let page = 0; page < PREFILTER_MAX_PAGES; page++) {
    const rows: StoredChannel[] = after === null
      ? await db.query<StoredChannel>(`${sql} ORDER BY c.stream_id LIMIT ${PREFILTER_LIMIT}`, params)
      : await db.query<StoredChannel>(`${sql} AND c.stream_id > ? ORDER BY c.stream_id LIMIT ${PREFILTER_LIMIT}`, [...params, after]);
    out.push(...rows);
    if (rows.length < PREFILTER_LIMIT) break;
    after = String(rows[rows.length - 1].stream_id);
  }
  return out;
}

export async function matchTeamsToChannels(
  leagueId: string,
  teams: SportsTeam[],
  config?: LeagueAutoLinkConfig
): Promise<LeagueMatchResult> {
  const enabledSourceIds = await getEnabledSourceIds();
  const suggestions: TeamLinkSuggestion[] = [];

  if (enabledSourceIds.length === 0) {
    for (const team of teams) {
      suggestions.push({ leagueId, team, candidates: [], best: null, autoAssign: false });
    }
    return { leagueId, suggestions, autoLinked: [], reviewable: suggestions };
  }

  // One batched query for the whole league instead of N per-team queries.
  const candidatesByTeam = await findCandidatesForTeams(teams, enabledSourceIds, config);

  for (const team of teams) {
    const candidates = candidatesByTeam.get(team.id) || [];
    suggestions.push({
      leagueId,
      team,
      candidates,
      best: candidates[0] || null,
      autoAssign: shouldAutoAssign(candidates),
    });
  }

  return {
    leagueId,
    suggestions,
    autoLinked: suggestions.filter((s) => s.autoAssign),
    reviewable: suggestions.filter((s) => !s.autoAssign && s.best),
  };
}
