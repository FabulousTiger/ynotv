// A finished sync must not collapse the list or move the scroll position.
import { act, createElement, type RefObject } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect, vi } from 'vitest';

const db = vi.hoisted(() => ({ total: 500, tag: 'old', hold: null as Promise<void> | null }));

vi.mock('../../db/db-operations', () => ({
  rawQuery: async (sql: string) => {
    await db.hold;
    if (/count\(/i.test(sql)) return [{ n: db.total }];
    return [{ stream_id: db.tag, name: db.tag }];
  },
}));
vi.mock('../../stores/uiStore', () => ({
  useUIStore: (select: (s: object) => unknown) => select({ channelSyncing: false, vodSyncing: false }),
}));

import * as components from '../components';
import { useChannelList, type PagedList } from '../data';
import type { ChannelFilter, MobileChannel } from '../logic';
import { useMobileStore } from '../store';

// Enough of a DOM container for React to run a component that renders nothing.
function fakeContainer() {
  const noop = () => {};
  Object.assign(window, { HTMLIFrameElement: class {} });
  const doc = { nodeType: 9, addEventListener: noop, removeEventListener: noop };
  return { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', ownerDocument: doc, addEventListener: noop, removeEventListener: noop, textContent: '' };
}

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe('paged list across a data version bump', () => {
  it('reloads rows without losing total or scroll; a filter change scrolls to top', async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const scrollTo = vi.fn();
    const parent = { current: { scrollTo } } as unknown as RefObject<HTMLDivElement>;
    const sourceIds = ['s'];
    let list!: PagedList<MobileChannel>;
    function Probe({ filter }: { filter: ChannelFilter }) {
      list = useChannelList(filter, sourceIds);
      components.useScrollToTop(parent, list.resetKey);
      // Like VirtualList: ask for the visible rows after every render.
      if (list.total) queueMicrotask(() => list.ensure(0, 10));
      return null;
    }
    const root = createRoot(fakeContainer() as unknown as Element);
    const render = (filter: ChannelFilter) => act(async () => { root.render(createElement(Probe, { filter })); });

    await render({ kind: 'all' });
    await flush();
    await flush();
    expect(list.total).toBe(500);
    expect(list.get(0)?.name).toBe('old');
    scrollTo.mockClear();

    let release!: () => void;
    db.hold = new Promise<void>((r) => { release = r; });
    db.total = 600;
    db.tag = 'new';
    await act(async () => { useMobileStore.getState().bumpData(); });
    // While the recount is running the old list stays as it was.
    expect(list.total).toBe(500);
    expect(list.get(0)?.name).toBe('old');

    await act(async () => { release(); });
    await flush();
    await flush();
    expect(list.total).toBe(600);
    expect(list.get(0)?.name).toBe('new');
    expect(scrollTo).not.toHaveBeenCalled();

    await render({ kind: 'favorites' });
    expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
    await act(async () => { root.unmount(); });
  });
});
