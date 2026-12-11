import * as fc from 'fast-check';
import { expect, it } from 'vitest';
import { MIN_PANE_HEIGHT, resizeSplitPanes, splitPaneHeights } from '../splitPanes';

const sizes = fc.array(fc.nat(100), { minLength: 2, maxLength: 12 });
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

it('allocates the available height with a floor for every open pane', () => {
  fc.assert(fc.property(sizes, fc.nat(2000), (weights, budget) => {
    const heights = splitPaneHeights(weights, budget);
    expect(heights.every((height) => height >= MIN_PANE_HEIGHT)).toBe(true);
    expect(sum(heights)).toBeCloseTo(Math.max(budget, MIN_PANE_HEIGHT * weights.length));
    splitPaneHeights(weights.map(() => 1), budget).forEach((height) => {
      expect(height).toBeCloseTo(Math.max(MIN_PANE_HEIGHT, budget / weights.length));
    });
  }));
});

it('transfers only the requested pair’s height and clamps at their minimum', () => {
  fc.assert(fc.property(sizes, fc.nat(1600), fc.nat(), fc.integer({ min: -2000, max: 2000 }), (weights, extra, index, delta) => {
    const before = index % (weights.length - 1);
    const after = before + 1;
    const budget = MIN_PANE_HEIGHT * weights.length + extra;
    const initial = splitPaneHeights(weights, budget);
    const final = splitPaneHeights(resizeSplitPanes(weights, budget, before, after, delta), budget);
    const allowed = Math.max(MIN_PANE_HEIGHT - initial[before], Math.min(delta, initial[after] - MIN_PANE_HEIGHT));
    final.forEach((height, i) => {
      expect(height).toBeCloseTo(initial[i] + (i === before ? allowed : i === after ? -allowed : 0));
    });
  }));
});

it('splits evenly if all persisted weights are zero', () => {
  const budget = 3 * MIN_PANE_HEIGHT + 60;
  expect(splitPaneHeights([0, 0, 0], budget)).toEqual(Array(3).fill(MIN_PANE_HEIGHT + 20));
  const weights = resizeSplitPanes([0, 0, 0], budget, 0, 2, 30);
  expect(splitPaneHeights(weights, budget)).toEqual([MIN_PANE_HEIGHT + 40, MIN_PANE_HEIGHT + 20, MIN_PANE_HEIGHT]);
});
