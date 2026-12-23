import { describe, it, expect, vi, beforeEach } from 'vitest';

const prefs = new Map<string, string>();
vi.mock('../../../db', () => ({
  db: {
    prefs: {
      get: vi.fn(async (key: string) => (prefs.has(key) ? { key, value: prefs.get(key) } : undefined)),
      put: vi.fn(async ({ key, value }: { key: string; value: string }) => { prefs.set(key, value); }),
    },
  },
}));

import { SPORT_CONFIG, DEFAULT_UPCOMING_LEAGUES } from '../config';
import { ALL_LEAGUES, useSportsSettingsStore } from '../../../stores/sportsSettingsStore';
import { getAvailableCategories, getAvailableLeagues } from '../utils';
import { CUP_LEAGUES, NEW_CUP_LEAGUE_IDS, addCupsForEnabledLeagues, CUPS_MIGRATION_PREF } from '../cups';

// Slugs that answered HTTP 200 with this league name on 2026-12-23
// (fixtures: data/espn-<slug>-scoreboard.json in the sandbox).
const VERIFIED_SLUGS: Record<string, string> = {
  'eng.fa': 'English FA Cup',
  'eng.league_cup': 'English Carabao Cup',
  'eng.charity': 'English FA Community Shield',
  'uefa.super_cup': 'UEFA Super Cup',
  'fifa.cwc': 'FIFA Club World Cup',
  'esp.copa_del_rey': 'Spanish Copa del Rey',
  'esp.super_cup': 'Spanish Supercopa',
  'ita.coppa_italia': 'Coppa Italia',
  'ita.super_cup': 'Italian Supercoppa',
  'ger.dfb_pokal': 'German Cup',
  'ger.super_cup': 'German Supercup',
  'fra.coupe_de_france': 'Coupe de France',
  'fra.super_cup': 'French Trophee des Champions',
  'ned.cup': 'Dutch KNVB Beker',
  'ned.supercup': 'Dutch Johan Cruyff Shield',
  'por.taca.portugal': 'Taca de Portugal',
  'usa.open': 'U.S. Open Cup',
  'concacaf.leagues.cup': 'Leagues Cup',
};

describe('cup competitions', () => {
  it('configures every cup with a verified ESPN slug', () => {
    for (const id of NEW_CUP_LEAGUE_IDS) {
      const cfg = SPORT_CONFIG[id];
      expect(cfg, id).toBeDefined();
      expect(cfg.sport).toBe('soccer');
      expect(VERIFIED_SLUGS[cfg.league], cfg.league).toBeDefined();
    }
    expect(Object.keys(VERIFIED_SLUGS).sort()).toEqual(NEW_CUP_LEAGUE_IDS.map((id) => SPORT_CONFIG[id].league).sort());
  });

  it('lists the cups in settings, the leagues tab and the soccer category', () => {
    const soccer = getAvailableCategories().find((c) => c.id === 'soccer');
    const available = getAvailableLeagues().map((l) => l.id);
    for (const cup of CUP_LEAGUES) {
      expect(ALL_LEAGUES.some((l) => l.id === cup.id)).toBe(true);
      expect(soccer?.leagues).toContain(cup.id);
      expect(available).toContain(cup.id);
    }
    expect(new Set(ALL_LEAGUES.map((l) => l.id)).size).toBe(ALL_LEAGUES.length);
  });

  it('fetches the English cups and UEFA competitions by default', () => {
    for (const id of ['soccer-eng.fa', 'soccer-eng.league_cup', 'soccer-uefa.europa', 'soccer-uefa.europa.conf']) {
      expect(DEFAULT_UPCOMING_LEAGUES).toContain(id);
    }
  });
});

describe('addCupsForEnabledLeagues', () => {
  it('adds the domestic and European cups of enabled leagues', () => {
    const out = addCupsForEnabledLeagues(['nfl', 'soccer-eng.1', 'soccer-esp.1']);
    expect(out.slice(0, 3)).toEqual(['nfl', 'soccer-eng.1', 'soccer-esp.1']);
    for (const id of ['soccer-eng.fa', 'soccer-eng.league_cup', 'soccer-eng.charity', 'soccer-esp.copa_del_rey',
      'soccer-uefa.super_cup', 'soccer-fifa.cwc']) {
      expect(out).toContain(id);
    }
    expect(out).not.toContain('soccer-ita.coppa_italia');
  });

  it('does not turn back on the UEFA leagues that existed before (the user turned them off)', () => {
    const out = addCupsForEnabledLeagues(['soccer-eng.1']);
    for (const id of ['soccer-uefa.champions', 'soccer-uefa.europa', 'soccer-uefa.europa.conf']) expect(out).not.toContain(id);
  });

  it('uses favourite teams leagues too, and leaves non-soccer lists alone', () => {
    const base = ['nfl', 'nba'];
    expect(addCupsForEnabledLeagues(base)).toBe(base);
    expect(addCupsForEnabledLeagues(base, ['soccer-ger.1'])).toContain('soccer-ger.dfb_pokal');
    expect(addCupsForEnabledLeagues(['soccer-usa.1'])).toEqual(['soccer-usa.1', 'soccer-usa.open', 'soccer-concacaf.leagues.cup']);
  });

  it('does not re-add cups the user already has or derive countries from cups', () => {
    const out = addCupsForEnabledLeagues(['soccer-uefa.champions']);
    expect(out).toEqual(['soccer-uefa.champions']);
  });
});

describe('sports settings migration', () => {
  beforeEach(() => {
    prefs.clear();
    useSportsSettingsStore.setState({ loaded: false });
  });

  it('turns on cups once for a saved list from before the cups', async () => {
    prefs.set('sports_enabled_leagues', JSON.stringify(['soccer-eng.1']));
    await useSportsSettingsStore.getState().loadSettings();
    const enabled = useSportsSettingsStore.getState().enabledLeagues;
    expect(enabled).toContain('soccer-eng.fa');
    expect(enabled).toContain('soccer-uefa.super_cup');
    expect(enabled).not.toContain('soccer-uefa.europa');
    expect(prefs.get(CUPS_MIGRATION_PREF)).toBe('1');

    // A cup the user turns off afterwards stays off.
    prefs.set('sports_enabled_leagues', JSON.stringify(['soccer-eng.1']));
    await useSportsSettingsStore.getState().loadSettings();
    expect(useSportsSettingsStore.getState().enabledLeagues).toEqual(['soccer-eng.1']);
  });
});
