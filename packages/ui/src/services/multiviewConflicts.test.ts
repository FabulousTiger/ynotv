import { describe, expect, it } from 'vitest';
import { multiviewConflicts } from './multiviewConflicts';

const cells = [
  { id: 2, sourceId: 'iptv', active: true, visible: true },
  { id: 3, sourceId: 'iptv', active: true, visible: true },
  { id: 4, sourceId: 'other', active: true, visible: true },
];

describe('multiviewConflicts', () => {
  it('marks all active visible cells on an over-capacity provider', () => {
    expect(multiviewConflicts(cells, () => 1)).toEqual(new Set([2, 3]));
    expect(multiviewConflicts(cells.map((cell) => ({ ...cell, sourceId: 'iptv' })), () => 2))
      .toEqual(new Set([2, 3, 4]));
  });

  it('allows exactly the limit and treats unknown limits as unlimited', () => {
    expect(multiviewConflicts(cells, () => 2).size).toBe(0);
    expect(multiviewConflicts(cells, () => null).size).toBe(0);
  });

  it('ignores inactive, hidden and unidentified cells', () => {
    const [first, second, third] = cells;
    expect(multiviewConflicts([
      first,
      { ...second, active: false },
      { ...third, sourceId: 'iptv', visible: false },
      { id: 5, active: true, visible: true },
    ], () => 1).size).toBe(0);
  });
});
