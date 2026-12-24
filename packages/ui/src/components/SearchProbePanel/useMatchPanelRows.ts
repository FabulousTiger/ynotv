import { useEffect, useState } from 'react';
import type { SportsEvent } from '@ynotv/core';
import { db, type StoredChannel, type TeamChannelLink } from '../../db';
import { searchGameStreams } from '../../services/sports/gameStreamSearcher';
import { buildMatchPanelRows, type LinkedChannel, type MatchPanelRow } from '../../services/sports/matchPanel';
import { buildTeamSearchQueries } from '../../services/sports/teamChannelMatcher';
import { useTeamChannelLinks, useTeamLinks } from '../../stores/teamChannelLinksStore';
import { useKickoffRefresh } from '../sports/useKickoffRefresh';

/** Enough rows for both groups; the panel's filters and probing work on all of them. */
export const MATCH_PANEL_LIMIT = 80;

async function linkedChannels(links: { link: TeamChannelLink; teamName: string }[]): Promise<LinkedChannel[]> {
  const out: LinkedChannel[] = [];
  for (const { link, teamName } of links) {
    const channel = await db.channels.get(link.stream_id).catch(() => undefined) as StoredChannel | undefined;
    if (channel) out.push({ channel, teamName });
  }
  return out;
}

/** The match's channels for the Search & probe panel: linked channels first, then listings and guide hits. */
export function useMatchPanelRows(event: SportsEvent | null | undefined): { rows: MatchPanelRow[]; loading: boolean } {
  const { ensureLoaded } = useTeamChannelLinks();
  useEffect(() => { if (event) void ensureLoaded(); }, [event, ensureLoaded]);
  const leagueId = event?.league?.id ?? '';
  const homeLinks = useTeamLinks(leagueId, event?.homeTeam?.id ?? '');
  const awayLinks = useTeamLinks(leagueId, event?.awayTeam?.id ?? '');
  const refresh = useKickoffRefresh(event?.startTime ? new Date(event.startTime).getTime() : undefined);
  const [state, setState] = useState<{ event: SportsEvent | null; rows: MatchPanelRow[]; loading: boolean }>({ event: null, rows: [], loading: false });

  useEffect(() => {
    if (!event) {
      setState({ event: null, rows: [], loading: false });
      return;
    }
    let cancelled = false;
    setState((prev) => ({ event, rows: prev.event?.id === event.id ? prev.rows : [], loading: true }));
    const links = [
      ...homeLinks.map((link) => ({ link, teamName: event.homeTeam.name })),
      ...awayLinks.map((link) => ({ link, teamName: event.awayTeam.name })),
    ];
    const queries = buildTeamSearchQueries(event.homeTeam.name, event.awayTeam.name, leagueId, event.title);
    Promise.all([
      linkedChannels(links),
      searchGameStreams(queries, leagueId, MATCH_PANEL_LIMIT, event).catch(() => []),
    ]).then(([linked, ranked]) => {
      if (!cancelled) setState({ event, rows: buildMatchPanelRows(linked, ranked), loading: false });
    });
    return () => { cancelled = true; };
  }, [event, leagueId, homeLinks, awayLinks, refresh]);

  return { rows: state.rows, loading: state.loading };
}
