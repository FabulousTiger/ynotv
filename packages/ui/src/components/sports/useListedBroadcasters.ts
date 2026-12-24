import { useEffect, useState } from 'react';
import type { SportsEvent } from '@ynotv/core';
import { listingCountries, loadBroadcasterTables } from '../../services/sports/eventStreamSearch';
import { getEventListings, listedBroadcasterNames } from '../../services/sports/tvListings';
import { useKickoffRefresh } from './useKickoffRefresh';

// The fixture's broadcasters from the TV listings (Norway first), or [] while loading or when none are listed.
// Listings are one cached page per country, so this costs no request per card.
export function useListedBroadcasters(event: SportsEvent): { name: string; country: string }[] {
  const [names, setNames] = useState<{ name: string; country: string }[]>([]);
  const start = new Date(event.startTime).getTime();
  const skip = event.status === 'finished' || event.league?.sport !== 'soccer';
  const refresh = useKickoffRefresh(skip ? undefined : start);
  useEffect(() => {
    if (skip) return;
    let alive = true;
    loadBroadcasterTables()
      .then((tables) => getEventListings({ start, home: event.homeTeam.name, away: event.awayTeam.name }, listingCountries(event, tables)))
      .then((listings) => { if (alive) setNames(listedBroadcasterNames(listings)); })
      .catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event.id, start, event.homeTeam.name, event.awayTeam.name, skip, refresh]);
  return skip ? [] : names;
}
