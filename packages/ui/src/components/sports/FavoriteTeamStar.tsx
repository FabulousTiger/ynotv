import type { SportsTeam } from '@ynotv/core';
import i18n from '../../i18n';
import { useAddFavorite, useIsFavorite, useRemoveFavorite } from '../../stores/sportsFavoritesStore';

/** One-tap favourite toggle shown next to a team name on game cards. */
export function FavoriteTeamStar({ team, leagueId }: { team: SportsTeam; leagueId: string }) {
  const isFavorite = useIsFavorite(team.id, leagueId);
  const addFavorite = useAddFavorite();
  const removeFavorite = useRemoveFavorite();
  if (!team.id || team.name === 'TBD') return null;
  const label = i18n.t('sports:toggleFavoriteTeam');
  return (
    <button
      type="button"
      className={`gc-fav-star ${isFavorite ? 'active' : ''}`}
      aria-pressed={isFavorite}
      aria-label={`${label}: ${team.name}`}
      title={`${label}: ${team.name}`}
      onClick={(e) => {
        e.stopPropagation();
        if (isFavorite) removeFavorite(team.id, leagueId);
        else addFavorite({ ...team, leagueId: team.leagueId || leagueId });
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {isFavorite ? '★' : '☆'}
    </button>
  );
}
