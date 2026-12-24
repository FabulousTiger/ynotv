import { useEffect, useState } from 'react';
import { kickoffRefreshDelay } from '../../services/sports/tvListings';

/** A counter that goes up whenever a fixture's listings should be read again (around kick-off channels change). */
export function useKickoffRefresh(kickoff: number | undefined): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (kickoff === undefined) return;
    const delay = kickoffRefreshDelay(kickoff);
    if (delay === null) return;
    const timer = setTimeout(() => setTick((n) => n + 1), delay);
    return () => clearTimeout(timer);
  }, [kickoff, tick]);
  return tick;
}
