import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { foldName, teamAliases, textMentionsTeam, sameTeam, containsPhrase, likePatternsFor } from '../teamNames';

describe('foldName', () => {
  it('folds diacritics and Nordic letters on both sides', () => {
    expect(foldName('Vålerenga')).toBe('valerenga');
    expect(foldName('Valerenga')).toBe('valerenga');
    expect(foldName('Atlético Madrid')).toBe('atletico madrid');
    expect(foldName('Bodø/Glimt')).toBe('bodo glimt');
    expect(foldName('Strømsgodset')).toBe('stromsgodset');
    expect(foldName('Bayern München')).toBe('bayern munchen');
    expect(foldName('Brighton & Hove Albion')).toBe('brighton and hove albion');
    expect(foldName("Nott'm Forest")).toBe('nottm forest');
    expect(foldName('Lørdagsfotball')).toBe('lordagsfotball');
  });

  it('is idempotent (property)', () => {
    fc.assert(fc.property(fc.string(), (s) => foldName(foldName(s)) === foldName(s)));
  });
});

describe('team aliases and matching', () => {
  it('knows common club short forms', () => {
    expect(teamAliases('Wolverhampton Wanderers')).toContain('wolves');
    expect(teamAliases('Manchester City')).toContain('man city');
    expect(teamAliases('Manchester United')).toContain('man utd');
    expect(teamAliases('Tottenham Hotspur')).toContain('spurs');
    expect(teamAliases('Ipswich Town')).toContain('ipswich');
    expect(teamAliases('Atlético Madrid')).toContain('atletico');
  });

  it('never makes a bare shared word an alias', () => {
    const generic = ['manchester', 'united', 'city', 'town', 'forest', 'real', 'inter', 'west', 'sheffield'];
    for (const name of ['Manchester City', 'Manchester United', 'Nottingham Forest', 'West Ham United', 'Sheffield Wednesday', 'Real Madrid']) {
      for (const g of generic) expect(teamAliases(name), `${name} -> ${g}`).not.toContain(g);
    }
  });

  it('matches whole phrases only (no substring false positives)', () => {
    expect(textMentionsTeam(foldName('Man City v Arsenal'), teamAliases('Manchester United'))).toBeNull();
    expect(textMentionsTeam(foldName('Internacional - Gremio'), teamAliases('Internazionale'))).toBeNull();
    expect(textMentionsTeam(foldName('Forest Green Rovers v Barnet'), teamAliases('Nottingham Forest'))).toBeNull();
    expect(textMentionsTeam(foldName('Hullabaloo live'), teamAliases('Hull City'))).toBeNull();
    expect(textMentionsTeam(foldName('PL: Wolves/Man Utd'), teamAliases('Wolverhampton Wanderers'))).toBe('wolves');
    expect(textMentionsTeam(foldName('Valerenga - Rosenborg'), teamAliases('Vålerenga'))).toBe('valerenga');
    expect(containsPhrase('sky sports premier league', 'premier')).toBe(true);
    expect(containsPhrase('sky sports premier league', 'premie')).toBe(false);
  });

  it('pairs FotMob and ESPN names', () => {
    expect(sameTeam('Ipswich Town', 'Ipswich')).toBe(true);
    expect(sameTeam('AFC Bournemouth', 'Bournemouth')).toBe(true);
    expect(sameTeam('Brighton & Hove Albion', 'Brighton and Hove Albion')).toBe(true);
    expect(sameTeam('Atlético Madrid', 'Atletico de Madrid')).toBe(true);
    expect(sameTeam('Manchester City', 'Manchester United')).toBe(false);
    expect(sameTeam('Sheffield United', 'Sheffield Wednesday')).toBe(false);
    expect(sameTeam('Newcastle United', 'Newcastle Jets')).toBe(false);
  });

  it('keeps clubs that share a city or a name apart', () => {
    expect(textMentionsTeam(foldName('Ligue 1: Paris Saint-Germain - Lens'), teamAliases('Paris FC'))).toBeNull();
    expect(textMentionsTeam(foldName('Ligue 1: Paris FC - Lens'), teamAliases('Paris FC'))).toBe('paris fc');
    expect(sameTeam('Dundee', 'Dundee United')).toBe(false);
    expect(sameTeam('Melbourne City FC', 'Melbourne Victory')).toBe(false);
    expect(sameTeam('Manchester United', 'Manchester United Women')).toBe(false);
    expect(sameTeam('Arsenal Women', 'Arsenal WFC')).toBe(true);
    expect(textMentionsTeam(foldName('WSL: Manchester United Women v Arsenal Women'), teamAliases('Manchester United'))).toBeNull();
    expect(textMentionsTeam(foldName('PL: Manchester United v Arsenal'), teamAliases('Manchester United'))).toBe('manchester united');
  });

  it('reads German club names with a number in front ("1. FC Köln" is "Köln")', () => {
    expect(textMentionsTeam(foldName('Bundesliga: Köln - Bayern München'), teamAliases('1. FC Köln'))).toBe('koln');
    expect(teamAliases('1. FC Heidenheim 1846')).toContain('heidenheim');
    expect(teamAliases('1. FC Union Berlin')).toContain('union berlin');
  });

  it('builds LIKE patterns that also catch accented spellings', () => {
    const toRe = (p: string) => new RegExp(`^${p.replace(/%/g, '.*').replace(/_/g, '.')}$`, 'i');
    const pats = likePatternsFor('valerenga');
    expect(pats.some((p) => toRe(p).test('Eliteserien: Vålerenga - Brann'))).toBe(true);
    expect(likePatternsFor('bodo glimt').some((p) => toRe(p).test('Bodø/Glimt - Molde'))).toBe(true);
  });

  it('knows single-club towns by their short name, and never a city two clubs share', () => {
    for (const [name, alias] of [['Swansea City', 'swansea'], ['Stoke City', 'stoke'], ['Derby County', 'derby'], ['Coventry City', 'coventry'], ['Preston North End', 'preston']]) {
      expect(teamAliases(name)).toContain(alias);
    }
    for (const [name, short] of [['Bristol City', 'Bristol'], ['Sheffield United', 'Sheffield'], ['Manchester City', 'Manchester'],
      ['Nottingham Forest', 'Nottingham'], ['Dundee United', 'Dundee'], ['Birmingham City', 'Birmingham'], ['Paris Saint-Germain', 'Paris']]) {
      expect(teamAliases(name, short), name).not.toContain(foldName(short));
    }
  });

  it('reads "Utd" and "United" as the same word', () => {
    expect(sameTeam('Oxford Utd', 'Oxford United')).toBe(true);
    expect(sameTeam('Manchester Utd', 'Manchester City')).toBe(false);
    expect(textMentionsTeam(foldName('Championship: Oxford Utd v Cardiff'), teamAliases('Oxford United'))).toBe('oxford utd');
    expect(textMentionsTeam(foldName('Dundee Utd v Hibernian'), teamAliases('Dundee United'))).toBe('dundee utd');
    expect(teamAliases('Leeds Utd')).toContain('leeds');
  });
});
