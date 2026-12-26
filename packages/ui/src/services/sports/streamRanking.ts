// Ranks candidate channels for one fixture: listed broadcaster channels first, then team
// names in EPG titles / channel names around kick-off, then default rights holders, with
// the user's country order (NO before GB by default) as the tie-breaker. Pure.

import type { StoredChannel } from '../../db';
import { clubChannelMatcher, namesAnotherContest } from './clubChannels';
import { foldName, pairAliases, teamAliases, textMentionsTeam } from './teamNames';
import type { EventListing } from './tvListings';
import {
  type BroadcasterTables,
  PL_SHORT,
  broadcasterForChannel,
  broadcastersForListingName,
  channelNameForms,
  isStreamingListing,
  normaliseListingName,
} from './broadcasters';
import { LANGUAGE_GROUPS, NORDIC, channelLanguage, channelTag, datesFitKickoff, filterByLanguage, inferredRegion, languageGroup, parseChannelLabel } from './channelLabels';
import type { StationCountries } from './channelLabels';

export interface WindowProgram {
  title: string;
  start: number; // epoch ms, after timeshift and overrides
  end: number;
}

export interface Candidate {
  channel: StoredChannel;
  categoryName?: string;
  programs: WindowProgram[];
  /** Came from the old name/title LIKE search (kept as the last fallback). */
  legacyHit?: boolean;
  /** Title of a live airing of the match in the football guide (Virgin Media, Allente); counts like an EPG hit. */
  guideTitle?: string;
}

export interface RankEvent {
  start: number;
  home: string;
  away: string;
  homeShort?: string;
  awayShort?: string;
  leagueId?: string;
}

export interface RankedChannel extends StoredChannel {
  matchScore?: number;
  /** Short label shown next to the channel: why it is suggested. */
  matchReason?: string;
  /** Likely audio language from the name/category prefix ("no", "sv", "da", "en", a country code). */
  language?: string;
  /** Country read from the name, category or EPG id ("no", "gb"). */
  region?: string;
  /** Other quality copies of the same channel that were folded into this row. */
  variantCount?: number;
  /** The folded copies themselves (best first), so the match panel can expand, probe and fall back to them. */
  copies?: RankedChannel[];
  /** Kept beyond the limit only so a language filter has rows; hidden when no filter is set. */
  languageReserve?: boolean;
  /** Which evidence put the channel in the list (the reason text is for people, this is for code). */
  evidence?: MatchEvidence;
  /** Full title of the guide programme that matched (the reason text is clipped). */
  matchTitle?: string;
  /** This copy's own guide names another fixture in the match window (not just another sport). */
  guideOtherMatch?: boolean;
}

// listed: a TV listing names the channel (listedGuideDiffers: its guide shows something else); family: another
// channel of a listed broadcaster; club: a channel named after one of the two clubs; epgOne: a guide title names one team; legacy: only the name search hit.
export type MatchEvidence = 'epg' | 'listed' | 'listedGuideDiffers' | 'family' | 'club' | 'name' | 'rights' | 'epgOne' | 'legacy';

const DROPPED_KINDS = new Set(['separator', 'placeholder', 'ended', 'vod']);
// A broadcaster's channels for another sport ("V Sport Golf") never carry its football.
const SUPERSPORT_OWN_LEAGUE = /^super ?sports? (psl|la ?liga|liga|play|blitz)\b/;
const OTHER_SPORT = /\b(golf|motor|motorsports?|vinter|hockey|nhl|nfl|nba|tennis|darts|racing|f1|ufc|boxing|cricket|rugby|cycling|hest|trav)\b/;

/** Country preference: the user's order, with Sweden and Denmark sharing a place right after Norway. */
export function regionOrder(countries: string[]): (region: string | undefined) => number {
  const order: string[] = [];
  for (const c of countries) {
    const key = c === 'dk' ? 'se' : c;
    if (!order.includes(key)) order.push(key);
    if (key === 'no' && !order.includes('se')) order.push('se');
  }
  return (region) => {
    if (!region) return order.length;
    const i = order.indexOf(region === 'dk' ? 'se' : region);
    return i === -1 ? order.length : i;
  };
}

/** The top `limit` rows plus more per language group, so a language filter is never empty for nothing; English keeps up to 40.
 *  Channels named after the match or one of its clubs are few and exact, so the limit never drops them. */
export function withLanguageReserve(ranked: RankedChannel[], limit: number, reserve = 5, englishReserve = 40): RankedChannel[] {
  const keep = new Set(ranked.slice(0, limit));
  for (const group of LANGUAGE_GROUPS) {
    let have = [...keep].filter((r) => languageGroup(r.language) === group).length;
    const cap = group === 'en' ? englishReserve : reserve;
    for (const r of filterByLanguage(ranked, [group])) {
      if (have >= cap) break;
      if (!keep.has(r)) {
        keep.add(r);
        have++;
      }
    }
  }
  const top = new Set(ranked.filter((r, i) => i < limit || r.evidence === 'name' || r.evidence === 'club'));
  return ranked.filter((r) => keep.has(r) || top.has(r)).map((r) => (top.has(r) ? r : { ...r, languageReserve: true }));
}

const MATCH_LENGTH_MS = 105 * 60 * 1000;
const MIN_OVERLAP_MS = 30 * 60 * 1000;
const FOOTBALL_WORDS = [
  'fotball', 'football', 'soccer', 'premier league', 'pl', 'championship', 'fa cup', 'cup', 'cupen', 'ligacup',
  'carabao', 'champions league', 'europa league', 'conference league', 'laliga', 'la liga', 'serie a', 'bundesliga',
  'ligue 1', 'super sunday', 'monday night football', 'lordagsfotball', 'sondagsfotball', 'fotballkveld',
  'matchday', 'live football', 'premier league live', 'v sport', 'boxing day',
];

/** Programmes that air during the match (at least 30 minutes of [kick-off, kick-off + 105 min]). */
export function programsInMatchWindow(programs: WindowProgram[], kickoff: number): WindowProgram[] {
  const end = kickoff + MATCH_LENGTH_MS;
  return programs.filter((p) => Math.min(p.end, end) - Math.max(p.start, kickoff) >= MIN_OVERLAP_MS);
}

function isFootballTitle(folded: string): boolean {
  return FOOTBALL_WORDS.some((w) => ` ${folded} `.includes(` ${w} `));
}

/** "Championship: Blackburn - Birmingham" names a fixture; "Premier League - Lørdagsfotball" does not. */
export function namesAFixture(title: string): boolean {
  const body = title.includes(':') ? title.slice(title.lastIndexOf(':') + 1) : title;
  const m = /^(.*\S)\s+(?:-|–|—|v|vs\.?)\s+(\S.*)$/i.exec(body.trim());
  if (!m) return false;
  return [m[1], m[2]].every((side) => {
    const f = foldName(side);
    return f.length >= 3 && !isFootballTitle(f) && !FOOTBALL_WORDS.includes(f);
  });
}

function namesReverse(name: string, homeAliases: string[], awayAliases: string[]): boolean {
  return [...name.matchAll(/\s(?:v|vs\.?)\s|\s*[-–—]\s*/gi)].some((m) => {
    const [left, right] = [foldName(name.slice(0, m.index)), foldName(name.slice(m.index + m[0].length))];
    return Boolean(textMentionsTeam(left, awayAliases) && textMentionsTeam(right, homeAliases))
      && !textMentionsTeam(left, homeAliases) && !textMentionsTeam(right, awayAliases);
  });
}

function clip(text: string, max = 42): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function rankCandidates(
  candidates: Candidate[],
  event: RankEvent,
  listings: EventListing[],
  tables: BroadcasterTables,
  stations?: StationCountries
): RankedChannel[] {
  const homeAliases = teamAliases(event.home, event.homeShort);
  const awayAliases = teamAliases(event.away, event.awayShort);
  const homePair = pairAliases(event.home, event.homeShort);
  const awayPair = pairAliases(event.away, event.awayShort);
  const clubSide = clubChannelMatcher(event);
  const countryOrder = tables.countries;
  const listedCountries = new Set(listings.map((l) => l.country));

  // Exact listed channel names and listed broadcaster families per country.
  // A form can be listed in several countries ("v sport 1" in NO and SE); the first listing of each country is kept.
  const exactForms = new Map<string, { country: string; label: string }[]>();
  // Names given to several matches at once prove nothing for this one; they only suggest the channel.
  const sharedForms: typeof exactForms = new Map();
  const listedFamilies = new Map<string, { country: string; label: string }>();
  for (const l of listings) {
    const shared = new Set((l.shared || []).map(normaliseListingName));
    for (const name of l.broadcasters) {
      const base = normaliseListingName(name);
      const into = shared.has(base) ? sharedForms : exactForms;
      for (const form of isStreamingListing(name) ? [] : channelNameForms(base)) {
        const entries = into.get(form) || [];
        if (!entries.some((e) => e.country === l.country)) entries.push({ country: l.country, label: name });
        into.set(form, entries);
      }
      for (const b of broadcastersForListingName(name, l.country, tables)) {
        if (!listedFamilies.has(b.id)) listedFamilies.set(b.id, { country: l.country, label: b.name });
      }
    }
  }
  // Default rights holders for countries without a listing for this fixture.
  const defaultFamilies = new Map<string, string>();
  const row = event.leagueId ? tables.competitions[event.leagueId] : undefined;
  for (const country of [...countryOrder, ...(tables.englishCountries || [])]) {
    if (listedCountries.has(country) || !row?.[country]) continue;
    for (const id of row[country]) if (!defaultFamilies.has(id)) defaultFamilies.set(id, country);
  }

  const rankOf = regionOrder(countryOrder);
  const orderLength = rankOf(undefined);
  const ranked: (RankedChannel & { quality: number; groupKey: string; rest: number })[] = [];
  const seen = new Set<string>();
  for (const cand of candidates) {
    const ch = cand.channel;
    if (seen.has(ch.stream_id)) continue;
    seen.add(ch.stream_id);

    const names = [ch.name, ch.alias].filter((n): n is string => Boolean(n));
    const labels = names.map((n) => parseChannelLabel(n, cand.categoryName, ch.epg_channel_id));
    const label = labels[0];
    if (!label || DROPPED_KINDS.has(label.kind)) continue;
    const isEvent = label.kind === 'event';
    // An event channel named for another day's match ("... 26/12" for a January cup tie).
    if (isEvent && !datesFitKickoff(label.dates, event.start)) continue;
    const norms = labels;
    const regions = [...new Set(norms.flatMap((n) => n.regions))];
    // No country anywhere: the station's other copies, a known brand or a Nordic station come before the broadcaster's country,
    // so the inferred country is settled first and the broadcaster is looked up there (a US station outside the user's countries).
    const guess = regions.length === 0 ? inferredRegion(label, stations) : undefined;
    const lookupRegions = guess ? [guess.region] : regions;
    let broadcaster = null as ReturnType<typeof broadcasterForChannel>;
    // Event slots of a broadcaster ("Viaplay NO 12") carry whatever is booked; only their name counts.
    if (!isEvent && !norms.some((n) => OTHER_SPORT.test(n.base))) {
      for (const n of norms) broadcaster = broadcaster || broadcasterForChannel(n.base, tables, lookupRegions);
    }
    // A tagged channel from another country (e.g. "SE: V sport ...") is not that broadcaster.
    if (broadcaster && lookupRegions.length > 0 && !lookupRegions.includes(broadcaster.country)) broadcaster = null;
    const nordic = regions.length === 0 && !guess && channelTag(label, cand.categoryName).language === NORDIC;
    const effectiveRegions = regions.length > 0 ? regions : guess ? [guess.region] : broadcaster && !nordic ? [broadcaster.country] : [];

    const windowPrograms = programsInMatchWindow(cand.programs, event.start);
    let epgBoth: string | null = null;
    let epgOne: string | null = null;
    let epgFootball = false;
    let epgOther = false;
    let epgOtherMatch = false;
    for (const p of windowPrograms) {
      const t = foldName(p.title);
      const h = textMentionsTeam(t, homeAliases);
      const a = textMentionsTeam(t, awayAliases);
      if (textMentionsTeam(t, homePair) && textMentionsTeam(t, awayPair)) epgBoth = epgBoth || p.title;
      else if (h || a) epgOne = epgOne || p.title;
      else if (namesAFixture(p.title)) epgOther = epgOtherMatch = true; // another match is on
      else if (isFootballTitle(t)) epgFootball = true;
      else epgOther = true;
    }
    // The football guide stands in for a provider EPG that is missing or generic.
    const fromGuide = !epgBoth && Boolean(cand.guideTitle);
    if (fromGuide) epgBoth = cand.guideTitle!;
    const nameText = norms.map((n) => n.base).join(' | ');
    const nameBoth = Boolean(textMentionsTeam(nameText, homePair) && textMentionsTeam(nameText, awayPair))
      && !namesAnotherContest(`${nameText} ${foldName(cand.categoryName)}`, event)
      // Without a date, "Beta v Alpha" is the return fixture of Alpha v Beta.
      && !(event.leagueId?.startsWith('soccer-') && label.dates.length === 0 && names.some((n) => namesReverse(n, homePair, awayPair)));

    const listedIn = (forms: typeof exactForms) => {
      for (const n of isEvent ? [] : norms) {
        const entries = forms.get(n.base) || [];
        // Irish viewers get the UK Sky and TNT channels, so an Irish listing names the "UK:" channel too.
        const hit = effectiveRegions.length > 0
          ? entries.find((e) => effectiveRegions.includes(e.country)) ?? entries.find((e) => e.country === 'ie' && effectiveRegions.includes('gb'))
          : entries[0];
        if (hit) return hit;
      }
      return undefined;
    };
    const exact = listedIn(exactForms);
    const sharedListing = exact ? undefined : listedIn(sharedForms);
    // SuperSport's league, news and pop-up channels only count when listed by name.
    const ownLeague = norms.some((n) => SUPERSPORT_OWN_LEAGUE.test(n.base));
    const family = broadcaster && !ownLeague ? listedFamilies.get(broadcaster.id) : undefined;
    const defaultCountry = broadcaster ? defaultFamilies.get(broadcaster.id) : undefined;
    const contradicted = epgOther && !epgBoth && !epgFootball;
    // Its own guide naming another match takes the club channel out of the club row too.
    const club = contradicted && epgOtherMatch ? null : clubSide?.(ch.name, cand.categoryName, regions);

    let score = 0;
    let reason = '';
    let evidence: MatchEvidence;
    if (exact) {
      // Listed by name; if its EPG shows something else, keep it but below EPG matches.
      score = contradicted ? 660 : 1000;
      evidence = epgBoth ? 'epg' : contradicted ? 'listedGuideDiffers' : 'listed';
      reason = contradicted
        ? `Listed TV ${exact.country.toUpperCase()}, EPG differs`
        : `TV ${exact.country.toUpperCase()}: ${exact.label.replace(/\s*[([]?\b(no|uk|gb|se|dk|us|ca|au|nz|ie|roi|za)\b[)\]]?\s*$/i, '').trim()}`;
    } else if (family && epgBoth) {
      score = 950;
      evidence = 'epg';
      reason = `TV ${family.country.toUpperCase()}: ${family.label} · ${fromGuide ? 'Guide' : 'EPG'}`;
    } else if (epgBoth) {
      score = 720;
      evidence = 'epg';
      reason = `${fromGuide ? 'Guide' : 'EPG'}: ${epgBoth}`;
    } else if (nameBoth) {
      score = 670;
      evidence = 'name';
      reason = 'Channel name';
    } else if (club) {
      // Above the broadcaster's other channels (520 plus up to 60), below every channel tied to this match.
      score = club === 'home' ? 596 : 595;
      evidence = 'club';
      reason = `Club channel: ${club === 'home' ? event.home : event.away}`;
    } else if (family && !contradicted) {
      // Same broadcaster but another of its channels: weaker than an EPG naming both teams.
      score = 520;
      evidence = 'family';
      reason = `TV ${family.country.toUpperCase()}: ${family.label}`;
    } else if (sharedListing && !contradicted) {
      score = 520;
      evidence = 'family';
      reason = `TV ${sharedListing.country.toUpperCase()}, several matches: ${sharedListing.label}`;
    } else if (defaultCountry && !contradicted) {
      score = epgFootball ? 450 : 400;
      evidence = 'rights';
      reason = `Rights ${defaultCountry.toUpperCase()}: ${broadcaster!.name}`;
    } else if (epgOne) {
      score = 250;
      evidence = 'epgOne';
      reason = `EPG: ${epgOne}`;
    } else if (cand.legacyHit) {
      score = 100;
      evidence = 'legacy';
      reason = 'Name match';
    } else {
      continue;
    }
    // Rights, listing or guide evidence; a bare name hit or a one-team guide title is weak.
    const strong = score >= 400;

    const region = effectiveRegions[0];
    const regionIndex = Math.min(...effectiveRegions.map(rankOf), orderLength);
    score += (orderLength - regionIndex) * 20;

    let language = channelLanguage({ ...label, regions: effectiveRegions }, cand.categoryName);
    if (!language && effectiveRegions.length === 0) language = channelTag(label, cand.categoryName).language; // Nordic stations
    let short = label.base;
    for (const [re, rep] of PL_SHORT) short = short.replace(re, rep);
    ranked.push({
      ...ch, matchScore: score, matchReason: clip(reason), language, region, evidence,
      matchTitle: epgBoth ?? epgOne ?? undefined,
      ...(contradicted && epgOtherMatch ? { guideOtherMatch: true } : {}),
      quality: label.quality,
      // A known country outside the user's order (US, AU, DE...) comes after the strong rows of the order,
      // not after its weak name hits (an NHL guide match on ESPN beats "NO: TV 2" name hits).
      rest: (region !== undefined && regionIndex === orderLength) || !strong ? 1 : 0,
      groupKey: club ? `club|${club}` : `${isEvent ? 'event' : ''}${region || '?'}|${short.replace(/^vsport\b/, 'v sport').replace(/^tv2\b/, 'tv 2').replace(/\bsports\b/g, 'sport')}`,
    });
  }

  ranked.sort((a, b) => a.rest - b.rest || (b.matchScore ?? 0) - (a.matchScore ?? 0) || b.quality - a.quality || a.name.localeCompare(b.name));
  // One row per channel: the best-scored, best-quality copy; the other copies are counted.
  const best = new Map<string, RankedChannel>();
  for (const { quality: _q, groupKey, rest: _r, ...row } of ranked) {
    const kept = best.get(groupKey);
    if (kept) {
      kept.variantCount = (kept.variantCount ?? 0) + 1;
      (kept.copies ??= []).push(row);
    } else best.set(groupKey, row);
  }
  return [...best.values()];
}
