import { describe, expect, it } from 'vitest';
import { keepEmptyMap } from '../keepEmptyMap';

describe('keepEmptyMap', () => {
  it('returns the same empty Map so React skips the re-render', () => {
    const empty = new Map<string, number>();
    expect(keepEmptyMap(empty)).toBe(empty);
  });

  it('clears a filled Map', () => {
    const filled = new Map([['a', 1]]);
    const next = keepEmptyMap(filled);
    expect(next).not.toBe(filled);
    expect(next.size).toBe(0);
    expect(filled.size).toBe(1);
  });
});
