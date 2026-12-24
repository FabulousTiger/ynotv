/**
 * Team Channel Links Store — links sports teams to provider channels (primary & backup streams).
 *
 * Persisted in the `team_channel_links` SQLite table. The store keeps an
 * in-memory copy for instant reads from match cards and mutates it
 * optimistically after each write.
 */

import { create } from 'zustand';
import { db, migrateLegacyTeamLink } from '../db';
import type { TeamChannelLink } from '../db';
import { getLeagueTeams } from '../services/sports';
import { AUTO_LINK_MIN_SCORE, matchTeamsToChannels, type TeamLinkSuggestion } from '../services/sports/teamChannelMatcher';

export interface TeamLinkInput {
  league_id: string;
  team_id: string;
  stream_id: string;
  channel_name: string;
  source_id?: string;
  priority?: number;
  auto?: number;
  confidence?: number;
}

interface TeamChannelLinksState {
  links: TeamChannelLink[];
  /** Index of `links` keyed by `${league_id}:${team_id}` → sorted by priority, for O(1) lookups. */
  teamIndex: Map<string, TeamChannelLink[]>;
  loaded: boolean;
  loading: boolean;
  ensureLoaded: () => Promise<void>;
  reload: () => Promise<void>;
  linkTeam: (input: TeamLinkInput) => Promise<void>;
  linkTeamAtSlot: (input: TeamLinkInput, targetSlot: number) => Promise<void>;
  unlinkTeamChannel: (leagueId: string, teamId: string, streamId: string) => Promise<void>;
  unlinkTeam: (leagueId: string, teamId: string) => Promise<void>;
  /** `teamIds`: the teams the league page lists, whose shown links are cleared too. */
  unlinkLeague: (leagueId: string, teamIds?: string[]) => Promise<void>;
  setPrimaryChannel: (leagueId: string, teamId: string, streamId: string) => Promise<void>;
  reorderTeamLinks: (leagueId: string, teamId: string, orderedStreamIds: string[]) => Promise<void>;
  bulkLink: (links: TeamChannelLink[]) => Promise<void>;
  autoLinkLeague: (
    leagueId: string,
    customConfig?: import('./leagueAutoLinkConfigStore').LeagueAutoLinkConfig
  ) => Promise<{ suggestions: TeamLinkSuggestion[]; autoLinked: number; teamCount: number }>;
}

let loadPromise: Promise<void> | null = null;

export function linkId(leagueId: string, teamId: string, streamId?: string): string {
  if (streamId) {
    return `${leagueId}:${teamId}:${streamId}`;
  }
  return `${leagueId}:${teamId}`;
}

/** Stable empty array so selectors for teams without links keep a constant reference. */
const EMPTY_TEAM_LINKS: TeamChannelLink[] = [];

/** Football team ids are shared by every competition (Liverpool is 364 in the league, cups and CL). */
export function teamScope(leagueId: string): string {
  return leagueId.startsWith('soccer-') ? 'soccer' : leagueId;
}

/** A team's links follow it across competitions, so a Premier League link also shows on cup cards. */
export function teamIndexKey(leagueId: string, teamId: string): string {
  return `${teamScope(leagueId)}:${teamId}`;
}

export function isSameTeam(l: TeamChannelLink, leagueId: string, teamId: string): boolean {
  return l.team_id === teamId && teamScope(l.league_id) === teamScope(leagueId);
}

function byPriority(a: TeamChannelLink, b: TeamChannelLink): number {
  return (a.priority ?? 0) - (b.priority ?? 0) || (a.updated_at ?? 0) - (b.updated_at ?? 0);
}

/** A team's links on `leagueId` cards: that competition's saved order first, then other competitions' links, each stream once. */
function orderTeamLinks(arr: TeamChannelLink[], leagueId?: string): TeamChannelLink[] {
  const own = arr.filter((l) => l.league_id === leagueId).sort(byPriority);
  const rest = arr.filter((l) => l.league_id !== leagueId).sort(byPriority);
  const seen = new Set<string>();
  const out: TeamChannelLink[] = [];
  for (const l of [...own, ...rest]) {
    if (seen.has(l.stream_id)) continue;
    seen.add(l.stream_id);
    out.push(l.priority === out.length ? l : { ...l, priority: out.length });
  }
  return out;
}

function sameLink(a: TeamChannelLink, b: TeamChannelLink): boolean {
  if (a === b) return true;
  const ka = Object.keys(a) as (keyof TeamChannelLink)[];
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}

/** Index key for one competition's view of a team; the scope key (`teamIndexKey`) holds the merged view. */
function leagueViewKey(leagueId: string, teamId: string): string {
  return `${leagueId}:${teamId}`;
}

/** Per-team views (one per competition with own rows, plus the merged scope view); unchanged views keep their array reference. */
function buildTeamIndex(
  links: TeamChannelLink[],
  prev?: Map<string, TeamChannelLink[]>
): Map<string, TeamChannelLink[]> {
  const byTeam = new Map<string, TeamChannelLink[]>();
  for (const l of links) {
    const key = teamIndexKey(l.league_id, l.team_id);
    const arr = byTeam.get(key);
    if (arr) arr.push(l);
    else byTeam.set(key, [l]);
  }

  const index = new Map<string, TeamChannelLink[]>();
  const put = (key: string, sorted: TeamChannelLink[]) => {
    const prevArr = prev?.get(key);
    const same = prevArr && prevArr.length === sorted.length && prevArr.every((l, i) => sameLink(l, sorted[i]));
    index.set(key, same ? prevArr : sorted);
  };
  for (const [key, arr] of byTeam) {
    put(key, orderTeamLinks(arr));
    for (const leagueId of new Set(arr.map((l) => l.league_id))) {
      const viewKey = leagueViewKey(leagueId, arr[0].team_id);
      if (viewKey !== key) put(viewKey, orderTeamLinks(arr, leagueId));
    }
  }
  return index;
}

function indexedTeamLinks(index: Map<string, TeamChannelLink[]>, leagueId: string, teamId: string): TeamChannelLink[] | undefined {
  return index.get(leagueViewKey(leagueId, teamId)) ?? index.get(teamIndexKey(leagueId, teamId));
}

/**
 * Returns all links for a team as shown on `leagueId` cards (0 = primary, 1+ = backups).
 */
export function getTeamLinks(links: TeamChannelLink[], leagueId: string, teamId: string): TeamChannelLink[] {
  return orderTeamLinks(links.filter((l) => isSameTeam(l, leagueId, teamId)), leagueId);
}

/** Saves `ordered` as `leagueId`'s own rows for the team, leaving other competitions' saved order alone. */
async function saveLeagueOrder(
  links: TeamChannelLink[],
  leagueId: string,
  teamId: string,
  ordered: TeamChannelLink[]
): Promise<TeamChannelLink[]> {
  const now = Date.now();
  const rows = ordered.map((l, idx) => ({
    ...l,
    id: linkId(leagueId, teamId, l.stream_id),
    league_id: leagueId,
    priority: idx,
    updated_at: now,
  }));
  const keep = new Set(rows.map((r) => r.id));
  for (const l of links) {
    if (isOwnRow(l, leagueId, teamId) && !keep.has(l.id)) await db.teamChannelLinks.delete(l.id).catch(() => {});
  }
  await db.teamChannelLinks.bulkPut(rows);
  return rows;
}

function isOwnRow(l: TeamChannelLink, leagueId: string, teamId: string): boolean {
  return l.league_id === leagueId && l.team_id === teamId;
}

/** Deletes every matching row, also saved copies the in-memory list no longer holds; returns the deleted ids. */
async function deleteEverywhere(links: TeamChannelLink[], matches: (l: TeamChannelLink) => boolean): Promise<Set<string>> {
  let saved: TeamChannelLink[] = [];
  try {
    saved = (await db.teamChannelLinks.toArray()) ?? [];
  } catch (err) {
    console.warn('[TeamChannelLinks] Could not read saved links before unlinking:', err);
  }
  const ids = new Set([...links, ...saved].filter(matches).map((l) => l.id));
  for (const id of ids) await db.teamChannelLinks.delete(id).catch(() => {});
  return ids;
}

function withOwnRows(links: TeamChannelLink[], leagueId: string, teamId: string, rows: TeamChannelLink[]): TeamChannelLink[] {
  return [...links.filter((l) => !isOwnRow(l, leagueId, teamId)), ...rows];
}

/** Reads every row, moving legacy `${league_id}:${team_id}` ids to the per-stream id. Saved priorities are kept. */
async function readLinks(): Promise<TeamChannelLink[]> {
  const isLegacy = (l: TeamChannelLink) => l.id === `${l.league_id}:${l.team_id}` && !!l.stream_id;
  let rawLinks = await db.teamChannelLinks.toArray();
  const legacy = rawLinks.filter(isLegacy);
  // The database moves each legacy row only while it still exists; then read what it holds now.
  for (const l of legacy) {
    await migrateLegacyTeamLink(l.id, linkId(l.league_id, l.team_id, l.stream_id)).catch((err) =>
      console.warn('[TeamChannelLinks] Could not migrate legacy link:', err)
    );
  }
  if (legacy.length > 0) rawLinks = await db.teamChannelLinks.toArray();
  const byId = new Map<string, TeamChannelLink>();
  for (const l of rawLinks) if (!isLegacy(l)) byId.set(l.id, { ...l, priority: l.priority ?? 0 });
  for (const l of rawLinks) {
    const id = isLegacy(l) ? linkId(l.league_id, l.team_id, l.stream_id) : l.id;
    if (!byId.has(id)) byId.set(id, { ...l, id, priority: l.priority ?? 0 }); // migration failed
  }
  return [...byId.values()];
}

/** Runs mutations of one team scope one after another, so concurrent unlinks never rewrite each other's rows. */
const teamLocks = new Map<string, Promise<unknown>>();
function withTeamLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = teamLocks.get(key) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => {});
  teamLocks.set(key, tail);
  tail.then(() => {
    if (teamLocks.get(key) === tail) teamLocks.delete(key);
  });
  return run;
}

/** Team ids for "Unlink all": null while the loaded roster still belongs to another league. */
export function rosterForUnlinkAll(
  selectedLeagueId: string,
  rosterLeagueId: string | null,
  teams: { id: string }[]
): string[] | null {
  if (!selectedLeagueId || rosterLeagueId !== selectedLeagueId) return null;
  return teams.map((t) => t.id);
}

/**
 * Returns the primary (or single) channel link for a team (for backward compatibility).
 */
export function getTeamLink(links: TeamChannelLink[], leagueId: string, teamId: string): TeamChannelLink | undefined {
  const teamLinks = getTeamLinks(links, leagueId, teamId);
  return teamLinks[0];
}

export const useTeamChannelLinksStore = create<TeamChannelLinksState>((set, get) => ({
  links: [],
  teamIndex: new Map(),
  loaded: false,
  loading: false,

  ensureLoaded: async () => {
    if (get().loaded) return;
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      set({ loading: true });
      try {
        const links = await readLinks();
        set((s) => ({
          links,
          teamIndex: buildTeamIndex(links, s.teamIndex),
          loaded: true,
          loading: false,
        }));
      } catch (err) {
        console.error('[TeamChannelLinks] Failed to load links:', err);
        // Do NOT mark as loaded — keep `loaded: false` so a later
        // ensureLoaded() call retries instead of treating the failure
        // as a successful (empty) load.
        set({ loading: false });
      } finally {
        loadPromise = null;
      }
    })();
    return loadPromise;
  },

  reload: async () => {
    const links = await readLinks();
    set((s) => ({
      links,
      teamIndex: buildTeamIndex(links, s.teamIndex),
      loaded: true,
      loading: false,
    }));
  },

  linkTeam: async (input) => {
    await get().ensureLoaded();
    if (!get().loaded) return; // load failed — don't mutate against empty state
    const existingTeamLinks = getTeamLinks(get().links, input.league_id, input.team_id);
    const existingIdx = existingTeamLinks.findIndex((l) => l.stream_id === input.stream_id);

    let priority: number;
    if (existingIdx !== -1) {
      // Re-linking an already-linked stream keeps its current slot.
      priority = existingTeamLinks[existingIdx].priority ?? existingIdx;
    } else if (input.priority !== undefined) {
      priority = input.priority;
    } else {
      priority = existingTeamLinks.length;
    }

    const link: TeamChannelLink = {
      id: linkId(input.league_id, input.team_id, input.stream_id),
      league_id: input.league_id,
      team_id: input.team_id,
      stream_id: input.stream_id,
      channel_name: input.channel_name,
      source_id: input.source_id,
      priority,
      auto: input.auto ?? 0,
      confidence: input.confidence ?? 1,
      updated_at: Date.now(),
    };

    // One list per competition with unique priorities, so there is never a second "primary".
    const others = existingTeamLinks.filter((l) => l.stream_id !== input.stream_id);
    const ordered = [...others, link].sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));
    const rows = await saveLeagueOrder(get().links, input.league_id, input.team_id, ordered);

    set((s) => {
      const next = withOwnRows(s.links, input.league_id, input.team_id, rows);
      return { links: next, teamIndex: buildTeamIndex(next, s.teamIndex) };
    });
  },

  linkTeamAtSlot: async (input, targetSlot) => {
    await get().ensureLoaded();
    if (!get().loaded) return; // load failed — don't mutate against empty state
    const existingTeamLinks = getTeamLinks(get().links, input.league_id, input.team_id);
    const existingLink = existingTeamLinks.find((l) => l.stream_id === input.stream_id);
    const others = existingTeamLinks.filter((l) => l.stream_id !== input.stream_id);

    const link: TeamChannelLink = {
      id: linkId(input.league_id, input.team_id, input.stream_id),
      league_id: input.league_id,
      team_id: input.team_id,
      stream_id: input.stream_id,
      channel_name: input.channel_name,
      source_id: input.source_id,
      priority: 0,
      auto: existingLink?.auto ?? input.auto ?? 0,
      confidence: existingLink?.confidence ?? input.confidence ?? 1,
      updated_at: Date.now(),
    };

    const clampedSlot = Math.max(0, Math.min(targetSlot, others.length));
    const reordered: TeamChannelLink[] = [
      ...others.slice(0, clampedSlot),
      link,
      ...others.slice(clampedSlot),
    ];

    const rows = await saveLeagueOrder(get().links, input.league_id, input.team_id, reordered);

    set((s) => {
      const next = withOwnRows(s.links, input.league_id, input.team_id, rows);
      return { links: next, teamIndex: buildTeamIndex(next, s.teamIndex) };
    });
  },

  unlinkTeamChannel: (leagueId, teamId, streamId) => withTeamLock(teamIndexKey(leagueId, teamId), async () => {
    await get().ensureLoaded();
    if (!get().loaded) return; // load failed — don't mutate against empty state
    const matches = (l: TeamChannelLink) => isSameTeam(l, leagueId, teamId) && l.stream_id === streamId;
    const removed = await deleteEverywhere(get().links, matches);

    // Close the gap in each competition's own list; other rows keep their saved order.
    const remaining = get().links.filter((l) => isSameTeam(l, leagueId, teamId) && !removed.has(l.id));
    const renumbered: TeamChannelLink[] = [];
    for (const league of new Set(remaining.map((l) => l.league_id))) {
      remaining
        .filter((l) => l.league_id === league)
        .sort(byPriority)
        .forEach((l, idx) => {
          if (l.priority !== idx) renumbered.push({ ...l, priority: idx });
        });
    }
    if (renumbered.length > 0) await db.teamChannelLinks.bulkPut(renumbered).catch(() => {});

    set((s) => {
      const byId = new Map(renumbered.map((l) => [l.id, l] as const));
      const next = s.links.filter((l) => !removed.has(l.id) && !matches(l)).map((l) => byId.get(l.id) ?? l);
      return { links: next, teamIndex: buildTeamIndex(next, s.teamIndex) };
    });
  }),

  unlinkTeam: (leagueId, teamId) => withTeamLock(teamIndexKey(leagueId, teamId), async () => {
    await get().ensureLoaded();
    if (!get().loaded) return; // load failed — don't mutate against empty state
    const removed = await deleteEverywhere(get().links, (l) => isSameTeam(l, leagueId, teamId));
    set((s) => {
      const next = s.links.filter((l) => !removed.has(l.id) && !isSameTeam(l, leagueId, teamId));
      return { links: next, teamIndex: buildTeamIndex(next, s.teamIndex) };
    });
  }),

  unlinkLeague: async (leagueId, teamIds) => {
    await get().ensureLoaded();
    if (!get().loaded) return; // load failed — don't mutate against empty state
    // The page shows each listed team's merged list, so clear that list for those teams;
    // teams with rows here that the page does not list lose only this league's rows.
    const teams = new Set(teamIds ?? []);
    const matches = (l: TeamChannelLink) => l.league_id === leagueId || (teams.has(l.team_id) && isSameTeam(l, leagueId, l.team_id));
    const removed = await deleteEverywhere(get().links, matches);
    set((s) => {
      const next = s.links.filter((l) => !removed.has(l.id) && !matches(l));
      return { links: next, teamIndex: buildTeamIndex(next, s.teamIndex) };
    });
  },

  setPrimaryChannel: async (leagueId, teamId, streamId) => {
    await get().ensureLoaded();
    if (!get().loaded) return; // load failed — don't mutate against empty state
    const teamLinks = getTeamLinks(get().links, leagueId, teamId);
    const targetIdx = teamLinks.findIndex((l) => l.stream_id === streamId);
    if (targetIdx === -1) return;

    const target = teamLinks[targetIdx];
    const rest = teamLinks.filter((_, idx) => idx !== targetIdx);
    const rows = await saveLeagueOrder(get().links, leagueId, teamId, [target, ...rest]);

    set((s) => {
      const next = withOwnRows(s.links, leagueId, teamId, rows);
      return { links: next, teamIndex: buildTeamIndex(next, s.teamIndex) };
    });
  },

  reorderTeamLinks: async (leagueId, teamId, orderedStreamIds) => {
    await get().ensureLoaded();
    if (!get().loaded) return; // load failed — don't mutate against empty state
    const teamLinks = getTeamLinks(get().links, leagueId, teamId);
    const linkMap = new Map(teamLinks.map((l) => [l.stream_id, l]));

    const reordered: TeamChannelLink[] = [];
    for (const sid of orderedStreamIds) {
      const l = linkMap.get(sid);
      if (l) {
        reordered.push(l);
        linkMap.delete(sid);
      }
    }
    reordered.push(...linkMap.values());
    if (reordered.length === 0) return;

    const rows = await saveLeagueOrder(get().links, leagueId, teamId, reordered);

    set((s) => {
      const next = withOwnRows(s.links, leagueId, teamId, rows);
      return { links: next, teamIndex: buildTeamIndex(next, s.teamIndex) };
    });
  },

  bulkLink: async (links) => {
    if (links.length === 0) return;
    await db.teamChannelLinks.bulkPut(links);
    set((s) => {
      const byId = new Map(s.links.map((l) => [l.id, l] as const));
      for (const l of links) byId.set(l.id, l);
      const next = Array.from(byId.values());
      return { links: next, teamIndex: buildTeamIndex(next, s.teamIndex) };
    });
  },

  autoLinkLeague: async (leagueId, customConfig) => {
    await get().ensureLoaded();
    if (!get().loaded) return { suggestions: [], autoLinked: 0, teamCount: 0 };
    const teams = await getLeagueTeams(leagueId);
    if (teams.length === 0) {
      return { suggestions: [], autoLinked: 0, teamCount: 0 };
    }

    // Never auto-link teams that already have a link — re-running auto-link must
    // not create a duplicate "primary" alongside an existing one.
    const alreadyLinked = new Set(
      get().links.filter((l) => teamScope(l.league_id) === teamScope(leagueId)).map((l) => l.team_id)
    );
    const unlinkedTeams = teams.filter((t) => !alreadyLinked.has(t.id));

    const { useLeagueAutoLinkConfigStore } = await import('./leagueAutoLinkConfigStore');
    let config = customConfig;
    if (!config) {
      await useLeagueAutoLinkConfigStore.getState().ensureLoaded();
      config = useLeagueAutoLinkConfigStore.getState().getConfig(leagueId);
    }

    const result = await matchTeamsToChannels(leagueId, unlinkedTeams, config);

    if (config.autoApply) {
      // Auto-apply links primary + backups up to the per-team count, each one confident on its own;
      // the league floor can only raise the bar.
      const minConfidence = Math.max(config.minConfidence ?? 0, AUTO_LINK_MIN_SCORE);
      const maxCandidates = config.maxCandidatesPerTeam ?? 1;
      const autoLinkedTeams = result.autoLinked
        .map((s) => ({
          s,
          eligible: s.candidates
            .filter((c) => c.score >= minConfidence)
            .slice(0, maxCandidates),
        }))
        .filter(({ eligible }) => eligible.length > 0);

      const autoLinks: TeamChannelLink[] = autoLinkedTeams.flatMap(({ s, eligible }) =>
        eligible.map((cand, idx) => ({
          id: linkId(leagueId, s.team.id, cand.channel.stream_id),
          league_id: leagueId,
          team_id: s.team.id,
          stream_id: cand.channel.stream_id,
          channel_name: cand.channel.alias || cand.channel.name,
          source_id: cand.channel.source_id,
          priority: idx,
          auto: 1,
          confidence: cand.score,
          updated_at: Date.now(),
        }))
      );
      if (autoLinks.length > 0) {
        await get().bulkLink(autoLinks);
      }
      return { suggestions: result.reviewable, autoLinked: autoLinkedTeams.length, teamCount: teams.length };
    }

    // Return all suggestions that found candidate channels so users can review and pick
    const matchingSuggestions = result.suggestions.filter((s) => s.candidates.length > 0);
    return {
      suggestions: matchingSuggestions,
      autoLinked: 0,
      teamCount: teams.length,
    };
  },
}));

export const useTeamChannelLinks = () => {
  const links = useTeamChannelLinksStore((s) => s.links);
  const loaded = useTeamChannelLinksStore((s) => s.loaded);
  const ensureLoaded = useTeamChannelLinksStore((s) => s.ensureLoaded);
  return { links, loaded, ensureLoaded };
};

/**
 * O(1) indexed lookup of a team's links (sorted by priority) for the hot path
 * (match cards). Returns a stable array reference that only changes when that
 * team's links actually change, so a card re-renders only when its own links do.
 */
export const useTeamLinks = (leagueId: string, teamId: string): TeamChannelLink[] =>
  useTeamChannelLinksStore((s) => indexedTeamLinks(s.teamIndex, leagueId, teamId) ?? EMPTY_TEAM_LINKS);
