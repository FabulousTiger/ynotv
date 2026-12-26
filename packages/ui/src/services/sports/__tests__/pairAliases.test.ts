import { describe, expect, it } from 'vitest';
import { rankCandidates, type Candidate } from '../streamRanking';
import { programmeNamesFixture } from '../footballGuide';
import { mergeBroadcasterTables } from '../broadcasters';

const tables = mergeBroadcasterTables(null);
const start = Date.parse('2026-12-26T15:00:00Z');
const fixture = { start, home: 'Blackburn Rovers', away: 'Birmingham City', homeShort: 'BLK', awayShort: 'BIR', leagueId: 'soccer-eng.2' };
const row = (name: string, title?: string): Candidate => ({
  channel: { stream_id: name, name, source_id: 's1', category_ids: [] } as any,
  programs: title ? [{ title, start, end: start + 2 * 3600_000 }] : [],
});
const evidence = (cand: Candidate, ev: any = fixture) => rankCandidates([cand], ev, [], tables)[0]?.evidence;

describe('a shared city counts as the club only beside its opponent', () => {
  it('in a channel name', () => {
    expect(evidence(row('SVC 14: Blackburn vs Birmingham 26/12'))).toBe('name');
    expect(evidence(row('SVC 15: Newcastle vs Nottingham 26/12'), { ...fixture, home: 'Newcastle United', away: 'Nottingham Forest' })).toBe('name');
    expect(evidence(row('SVC 16: Birmingham vs Watford 26/12'))).toBeUndefined();
    expect(evidence(row('EFL: Birmingham'))).toBeUndefined();
  });

  it('in a guide title, and never from the city alone', () => {
    expect(evidence(row('XX: Example Sport', 'Blackburn v Birmingham'))).toBe('epg');
    expect(evidence(row('XX: Example Sport', 'Birmingham by Night'))).toBeUndefined();
    expect(programmeNamesFixture('Blackburn - Birmingham', fixture as any)).toBe(true);
  });

  it('never for a city whose clubs could meet the same opponent', () => {
    expect(evidence(row('SVC 17: Blackburn vs Sheffield 26/12'), { ...fixture, away: 'Sheffield United' })).toBeUndefined();
    expect(evidence(row('SVC 18: Blackburn vs Bristol 26/12'), { ...fixture, away: 'Bristol City' })).toBeUndefined();
    expect(programmeNamesFixture('Oxford City v Reading', { ...fixture, home: 'Oxford United', away: 'Reading' } as any)).toBe(false);
    expect(programmeNamesFixture('Cambridge City v Reading', { ...fixture, home: 'Cambridge United', away: 'Reading' } as any)).toBe(false);
  });

  it('never for the women\'s side, also when the full club name stands before it', () => {
    expect(programmeNamesFixture('Blackburn v Birmingham City Women', fixture as any)).toBe(false);
    expect(programmeNamesFixture('Watford v Swansea City Women', { ...fixture, home: 'Watford', away: 'Swansea City' } as any)).toBe(false);
    expect(programmeNamesFixture('Watford v Swansea City', { ...fixture, home: 'Watford', away: 'Swansea City' } as any)).toBe(true);
  });
});
