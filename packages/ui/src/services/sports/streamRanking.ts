// Ranks candidate channels for one fixture: listed broadcaster channels first, then team
// names in EPG titles / channel names around kick-off, then default rights holders, with
// the user's country order (NO before GB by default) as the tie-breaker. Pure.

import type { StoredChannel } from '../../db';
import { foldName, teamAliases, textMentionsTeam } from './teamNames';
import type { EventListing } from './tvListings';
import {
  type BroadcasterTables,
  broadcasterForChannel,
  broadcastersForListingName,
  channelNameForms,
  normaliseChannelName,
  normaliseListingName,
} from './broadcasters';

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

function clip(text: string, max = 42): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function rankCandidates(
  candidates: Candidate[],
  event: RankEvent,
  listings: EventListing[],
  tables: BroadcasterTables
): RankedChannel[] {
  const homeAliases = teamAliases(event.home, event.homeShort);
  const awayAliases = teamAliases(event.away, event.awayShort);
  const countryOrder = tables.countries;
  const listedCountries = new Set(listings.map((l) => l.country));

  // Exact listed channel names and listed broadcaster families per country.
  const exactForms = new Map<string, { country: string; label: string }>();
  const listedFamilies = new Map<string, { country: string; label: string }>();
  for (const l of listings) {
    for (const name of l.broadcasters) {
      const base = normaliseListingName(name);
      for (const form of channelNameForms(base)) {
        if (!exactForms.has(form)) exactForms.set(form, { country: l.country, label: name });
      }
      for (const b of broadcastersForListingName(name, l.country, tables)) {
        if (!listedFamilies.has(b.id)) listedFamilies.set(b.id, { country: l.country, label: b.name });
      }
    }
  }
  // Default rights holders for countries without a listing for this fixture.
  const defaultFamilies = new Map<string, string>();
  const row = event.leagueId ? tables.competitions[event.leagueId] : undefined;
  for (const country of countryOrder) {
    if (listedCountries.has(country) || !row?.[country]) continue;
    for (const id of row[country]) if (!defaultFamilies.has(id)) defaultFamilies.set(id, country);
  }

  const ranked: RankedChannel[] = [];
  const seen = new Set<string>();
  for (const cand of candidates) {
    const ch = cand.channel;
    if (seen.has(ch.stream_id)) continue;
    seen.add(ch.stream_id);

    const names = [ch.name, ch.alias].filter((n): n is string => Boolean(n));
    const norms = names.map((n) => normaliseChannelName(n, cand.categoryName));
    const regions = [...new Set(norms.flatMap((n) => n.regions))];
    let broadcaster = null as ReturnType<typeof broadcasterForChannel>;
    for (const n of norms) broadcaster = broadcaster || broadcasterForChannel(n.base, tables);
    // A tagged channel from another country (e.g. "SE: V sport ...") is not that broadcaster.
    if (broadcaster && regions.length > 0 && !regions.includes(broadcaster.country)) broadcaster = null;
    const effectiveRegions = regions.length > 0 ? regions : broadcaster ? [broadcaster.country] : [];

    const windowPrograms = programsInMatchWindow(cand.programs, event.start);
    let epgBoth: string | null = null;
    let epgOne: string | null = null;
    let epgFootball = false;
    let epgOther = false;
    for (const p of windowPrograms) {
      const t = foldName(p.title);
      const h = textMentionsTeam(t, homeAliases);
      const a = textMentionsTeam(t, awayAliases);
      if (h && a) epgBoth = epgBoth || p.title;
      else if (h || a) epgOne = epgOne || p.title;
      else if (namesAFixture(p.title)) epgOther = true; // another match is on
      else if (isFootballTitle(t)) epgFootball = true;
      else epgOther = true;
    }
    const nameText = norms.map((n) => n.base).join(' | ');
    const nameBoth = Boolean(textMentionsTeam(nameText, homeAliases) && textMentionsTeam(nameText, awayAliases));

    let exact: { country: string; label: string } | undefined;
    for (const n of norms) exact = exact || exactForms.get(n.base);
    if (exact && effectiveRegions.length > 0 && !effectiveRegions.includes(exact.country)) exact = undefined;
    const family = broadcaster ? listedFamilies.get(broadcaster.id) : undefined;
    const defaultCountry = broadcaster ? defaultFamilies.get(broadcaster.id) : undefined;
    const contradicted = epgOther && !epgBoth && !epgFootball;

    let score = 0;
    let reason = '';
    if (exact) {
      // Listed by name; if its EPG shows something else, keep it but below EPG matches.
      score = contradicted ? 540 : 1000;
      reason = contradicted
        ? `Listed TV ${exact.country.toUpperCase()}, EPG differs`
        : `TV ${exact.country.toUpperCase()}: ${exact.label.replace(/\s*[([]?\b(no|uk|gb)\b[)\]]?\s*$/i, '').trim()}`;
    } else if (family && epgBoth) {
      score = 950;
      reason = `TV ${family.country.toUpperCase()}: ${family.label} · EPG`;
    } else if (family && !contradicted) {
      // Same broadcaster but another of its channels: weaker than an EPG naming both teams.
      score = 520;
      reason = `TV ${family.country.toUpperCase()}: ${family.label}`;
    } else if (epgBoth) {
      score = 600;
      reason = `EPG: ${epgBoth}`;
    } else if (nameBoth) {
      score = 550;
      reason = 'Channel name';
    } else if (defaultCountry && !contradicted) {
      score = epgFootball ? 450 : 400;
      reason = `Rights ${defaultCountry.toUpperCase()}: ${broadcaster!.name}`;
    } else if (epgOne) {
      score = 250;
      reason = `EPG: ${epgOne}`;
    } else if (cand.legacyHit) {
      score = 100;
      reason = 'Name match';
    } else {
      continue;
    }
    if (epgBoth && score < 950 && score !== 600) score += 40;

    const regionIndex = Math.min(...effectiveRegions.map((r) => {
      const i = countryOrder.indexOf(r);
      return i === -1 ? countryOrder.length : i;
    }), countryOrder.length);
    score += (countryOrder.length - regionIndex) * 20;

    ranked.push({ ...ch, matchScore: score, matchReason: clip(reason) });
  }

  return ranked.sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0) || a.name.localeCompare(b.name));
}
