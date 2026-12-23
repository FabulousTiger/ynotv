import type { SportsEvent } from '@ynotv/core';

// ESPN soccer team ids are shared by every soccer competition (Liverpool is 364 in
// eng.1, eng.fa and uefa.champions), so a soccer favourite matches its cup ties too.
export function sameTeamIdSpace(a: string | undefined, b: string | undefined): boolean {
  const x = a?.trim().toLowerCase();
  const y = b?.trim().toLowerCase();
  if (!x || !y) return false;
  return x === y || (x.startsWith('soccer-') && y.startsWith('soccer-'));
}

/** Splits events into the user's favourite-team fixtures (first) and the rest, keeping order. */
export function splitFavoriteEvents<F>(
  events: SportsEvent[],
  favorites: F[],
  involves: (event: SportsEvent, favorite: F) => boolean
): { favoriteEvents: SportsEvent[]; otherEvents: SportsEvent[] } {
  const favoriteEvents: SportsEvent[] = [];
  const otherEvents: SportsEvent[] = [];
  for (const e of events) {
    if (favorites.some((f) => involves(e, f))) favoriteEvents.push(e);
    else otherEvents.push(e);
  }
  return { favoriteEvents, otherEvents };
}

/** Events grouped by local calendar day, in first-seen order; each group has that day's date. */
export function groupEventsByDay(events: SportsEvent[]): { day: Date; events: SportsEvent[] }[] {
  const groups = new Map<string, { day: Date; events: SportsEvent[] }>();
  for (const e of events) {
    const start = new Date(e.startTime);
    const key = start.toDateString();
    const g = groups.get(key);
    if (g) g.events.push(e);
    else groups.set(key, { day: new Date(start.getFullYear(), start.getMonth(), start.getDate()), events: [e] });
  }
  return [...groups.values()];
}

/** "soccer-eng.fa" from an ESPN event's own league slug, for team-schedule events. */
export function soccerLeagueKey(slug: string | undefined, fallback: string): string {
  return slug ? `soccer-${slug.toLowerCase()}` : fallback;
}
