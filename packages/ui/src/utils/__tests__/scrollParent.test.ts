import { afterEach, describe, expect, it, vi } from 'vitest';
import { findScrollParent } from '../scrollParent';

// Tiny DOM stand-ins (the UI tests run in node): parent links, overflow style, contains().
interface FakeEl { parentElement: FakeEl | null; overflowY: string; isConnected: boolean; contains(o: FakeEl): boolean }
function el(parent: FakeEl | null, overflowY = 'visible'): FakeEl {
  const self: FakeEl = {
    parentElement: parent,
    overflowY,
    isConnected: true,
    contains(o) {
      for (let p: FakeEl | null = o; p; p = p.parentElement) if (p === self) return true;
      return false;
    },
  };
  return self;
}

describe('findScrollParent', () => {
  const body = el(null);
  const getComputedStyle = vi.fn((e: FakeEl) => ({ overflowY: e.overflowY }));
  vi.stubGlobal('document', { body });
  vi.stubGlobal('window', { getComputedStyle });
  afterEach(() => getComputedStyle.mockClear());

  it('walks once, then answers from the cache without style reads', () => {
    const scroller = el(body, 'auto');
    const mid = el(scroller);
    const list = el(mid);
    const cache = { current: null };
    expect(findScrollParent(list as unknown as HTMLElement, cache)).toBe(scroller);
    expect(getComputedStyle).toHaveBeenCalledTimes(2);
    for (let i = 0; i < 50; i++) findScrollParent(list as unknown as HTMLElement, cache);
    expect(getComputedStyle).toHaveBeenCalledTimes(2);
  });

  it('walks again when the cached scroller is gone or no longer an ancestor', () => {
    const a = el(body, 'scroll');
    const list = el(a);
    const cache = { current: null as HTMLElement | null };
    findScrollParent(list as unknown as HTMLElement, cache);
    a.isConnected = false;
    const b = el(body, 'auto');
    list.parentElement = b;
    expect(findScrollParent(list as unknown as HTMLElement, cache)).toBe(b);
  });

  it('falls back to the direct parent when nothing scrolls, without caching it', () => {
    const p = el(body);
    const list = el(p);
    const cache = { current: null };
    expect(findScrollParent(list as unknown as HTMLElement, cache)).toBe(p);
    expect(cache.current).toBe(null);
  });
});
