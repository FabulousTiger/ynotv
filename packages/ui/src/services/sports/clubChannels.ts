// Channels a provider names after one club inside a football league ("LEAGUE2X: EXAMPLE TOWN").
// They usually carry that club's matches, so both clubs' channels are suggested, never as certain. Pure.

import { foldName, teamAliases } from './teamNames';
import { labelSegments } from './channelLabels';

export type ClubSide = 'home' | 'away';

interface ClubEvent {
  home: string;
  away: string;
  homeShort?: string;
  awayShort?: string;
  leagueId?: string;
}

// League words -> country of the league. "gb" words fit English fixtures; Scotland has its own words.
const LEAGUE_WORDS: [RegExp, string][] = [
  [/\b(spfl|scottish)\b/, 'sco'],
  [/\b(epl|efl|premier league|championship|champ|national league|league ?(one|two|1|2)[a-z]?|l[12]|fa cup|carabao)\b/, 'gb'],
  [/\bserie [ab]\b/, 'it'],
  [/\bla ?liga\b/, 'es'],
  [/\b2? ?bundesliga\b/, 'de'],
  [/\b(ligue [12]|l[12])\b/, 'fr'],
  [/\beredivisie\b/, 'nl'],
  [/\b(primeira liga|liga portugal)\b/, 'pt'],
  [/\b(eliteserien|obos ?ligaen)\b/, 'no'],
  [/\b(allsvenskan|superettan)\b/, 'se'],
  [/\bsuperligaen\b/, 'dk'],
  [/\bmls\b/, 'us'],
];
/** LIKE patterns that hit every channel or category name the league and football words can hit; the matcher decides. */
export const CLUB_CONTEXT_LIKES = [
  'epl', 'efl', 'league', 'champ', 'l1', 'l2', 'fa%cup', 'carabao', 'spfl', 'scottish', 's_rie', 'liga', 'ligue', 'eredivisie', 'eliteserien',
  'allsvenskan', 'superettan', 'mls', 'football', 'soccer', 'f_tbol', 'fotball', 'fotboll', 'fodbold', 'fu%ball', 'voetbal', 'calcio',
].map((w) => `%${w}%`);
/** A goals show or several matches at once: it says nothing about the channel of a single match. */
export const NOT_A_MATCH = /\b(goals? ?(show|rush|express|zone)|goalshow|multi ?(view|match)|konferenz|conference show|studio)\b/i;
const WOMENS_LEAGUE = /\.w\.|wchampions|nwsl|wsl/;
const FOOTBALL = /\b(football|soccer|futbol|fotball|fotboll|fodbold|fussball|voetbal|calcio)\b/;
const NOT_THIS_TEAM = /\b(women|womens|ladies|wsl|nwsl|feminin\w*|femenin\w*|frauen|u ?(1[5-9]|2[0-3])|youth|academy|reserves|legends)\b/;
const NOT_LIVE_FOOTBALL = /\b(radio|replays?|24 7|highlights|classics?|archive|magazine|club tv|podcast)\b/;
const OTHER_SPORT = /\b(rugby|cricket|darts|hockey|nhl|nba|nfl|ncaa\w*|college|american football|basketball|netball|super league|snooker|tennis|esports?|gaming)\b/;
// ESPN league prefix -> country ("soccer-eng.2"); uefa cups hold clubs of every country.
const ESPN_COUNTRY: Record<string, string> = {
  eng: 'gb', wal: 'gb', sco: 'sco', ita: 'it', esp: 'es', ger: 'de', fra: 'fr', ned: 'nl', por: 'pt', nor: 'no', swe: 'se', den: 'dk', usa: 'us', uefa: 'any',
};

/** A name or category that belongs to the women's or youth side, a recording, or another sport of a football fixture's clubs. */
export function namesAnotherContest(text: string, event: ClubEvent): boolean {
  const own = `${foldName(event.home)} ${foldName(event.away)}`;
  const league = event.leagueId || '';
  if (NOT_THIS_TEAM.test(text) && !NOT_THIS_TEAM.test(own) && !WOMENS_LEAGUE.test(league)) return true;
  if (NOT_A_MATCH.test(text) || /\b(highlights?|replays?|preview|press conference|full match|classics?)\b/.test(text)) return true;
  return league.startsWith('soccer-') && OTHER_SPORT.test(text) && !FOOTBALL.test(text);
}

// "EFL: Watford - Millwall" is a fixture: before " - <club>" only league words, a country code and a season may stand.
function namesOpponent(name: string): boolean {
  const last = name.split(/[|:]/).filter((part) => foldName(part)).pop() ?? '';
  const before = /^(.*)\s[-–]\s/.exec(last)?.[1];
  if (!before) return false;
  const rest = [...LEAGUE_WORDS.map(([re]) => re), FOOTBALL].reduce((text, re) => text.replace(new RegExp(re, 'g'), ' '), foldName(before));
  return rest.split(' ').some((w) => !/^(\d*|[a-z]{2}|cup|clubs?|teams?)$/.test(w));
}

const clean = (folded: string) => folded.replace(/\butd\b/g, 'united').replace(/\b(fc|afc)\b/g, ' ').replace(/\s+/g, ' ').trim();

export type ClubMatcher = (name: string, categoryName: string | undefined, regions: string[]) => ClubSide | null;

/** Matcher for one fixture: which of its two clubs a channel is named after, or null. No matcher for a competition without club channels. */
export function clubChannelMatcher(event: ClubEvent): ClubMatcher | null {
  const league = (event.leagueId || '').replace(/^soccer-/, '');
  const country = ESPN_COUNTRY[league.split('.')[0]];
  const womens = WOMENS_LEAGUE.test(league) || NOT_THIS_TEAM.test(`${foldName(event.home)} ${foldName(event.away)}`);
  if (!country || womens) return null;
  const home = new Set(teamAliases(event.home, event.homeShort).map(clean));
  const away = new Set(teamAliases(event.away, event.awayShort).map(clean));

  return (name, categoryName, regions) => {
    const segments = labelSegments(name);
    let club = segments.pop();
    if (!club) return null;
    // "XX: LEAGUE2X EXAMPLE TOWN": the league word leads the club instead of standing before a separator.
    for (const [re] of LEAGUE_WORDS) {
      const m = re.exec(club);
      if (m && m.index === 0 && m[0].length < club.length) {
        segments.push(m[0]);
        club = club.slice(m[0].length).trim();
        break;
      }
    }
    const label = clean(club);
    const side = home.has(label) ? 'home' : away.has(label) ? 'away' : null;
    if (!side || namesOpponent(name)) return null;

    const context = `${segments.join(' ')} ${foldName(categoryName)}`;
    if (NOT_THIS_TEAM.test(context) || NOT_LIVE_FOOTBALL.test(context) || OTHER_SPORT.test(context)) return null;
    const leagues = LEAGUE_WORDS.filter(([re]) => re.test(context)).map(([, c]) => c);
    const region = country === 'sco' ? 'gb' : country;
    if (leagues.length > 0) {
      // "SCOTTISH CHAMPIONSHIP" is Scotland's, whatever the second word says.
      const named = leagues.includes('sco') ? ['sco'] : leagues;
      if (country !== 'any' && !named.includes(country)) return null;
      // A UK provider category may hold any country's league; "Premier League" outside the UK is another league.
      const homes = country === 'any' ? named.map((c) => (c === 'sco' ? 'gb' : c)) : [region];
      const allowed = regions.length === 0 || regions.some((r) => homes.includes(r)) || (regions.includes('gb') && !named.includes('gb'));
      return allowed ? side : null;
    }
    // Just "football": the same country must be named, since clubs of different countries share names.
    return FOOTBALL.test(context) && country !== 'any' && country !== 'us' && regions.includes(region) ? side : null;
  };
}
