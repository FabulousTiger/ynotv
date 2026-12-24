// Nearest scrolling ancestor, remembered in `cache`: the virtualizer asks on every render, and each
// getComputedStyle in the walk forces a style recalc (costly while the window is being resized).

export interface ScrollParentCache {
  current: HTMLElement | null;
}

export function findScrollParent(el: HTMLElement, cache: ScrollParentCache): HTMLElement | null {
  const known = cache.current;
  if (known && known.isConnected && known !== el && known.contains(el)) return known;
  let parent: HTMLElement | null = el.parentElement;
  while (parent && parent !== document.body) {
    const overflow = window.getComputedStyle(parent).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') {
      cache.current = parent;
      return parent;
    }
    parent = parent.parentElement;
  }
  cache.current = null;
  return el.parentElement;
}
