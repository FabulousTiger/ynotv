import fc from 'fast-check';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutPersistence, type SavedLayoutState } from '../useLayoutPersistence';

const base = vi.hoisted(() => ({
  sendToSlot: vi.fn(),
  notifyMainLoaded: vi.fn(),
  switchLayout: vi.fn(),
  setEngineMode: vi.fn(),
  swapWithMain: vi.fn(),
}));

vi.mock('../useMultiview', () => ({
  useMultiview: () => ({ ...base, layout: '2x2', engineMode: 'hls', slots: [{ id: 2, active: false }] }),
}));

const legacy: SavedLayoutState = {
  layout: '2x2',
  mainChannel: { channelName: 'Main', channelUrl: 'https://example.test/main', sourceName: 'Provider One' },
  slots: [{ id: 2, active: true, channelName: 'Second', channelUrl: 'https://example.test/second', sourceName: 'Provider Two' }],
};

function mount(onLoadMainChannel = vi.fn()) {
  let result!: ReturnType<typeof useLayoutPersistence>;
  function Harness() {
    result = useLayoutPersistence({ enabled: true, onLoadMainChannel });
    return null;
  }
  renderToStaticMarkup(createElement(Harness));
  return result;
}

describe('layout persistence', () => {
  let stored: string | null;

  beforeEach(() => {
    stored = null;
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.stubGlobal('window', {});
    vi.stubGlobal('localStorage', {
      getItem: () => stored,
      setItem: (_key: string, value: string) => { stored = value; },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('restores a legacy state with its original names and URLs', async () => {
    const onLoadMainChannel = vi.fn();
    const pending = mount(onLoadMainChannel).restoreLayoutState(legacy);
    await vi.runAllTimersAsync();
    await pending;

    expect(onLoadMainChannel).toHaveBeenCalledWith('Main', 'https://example.test/main', 'Provider One', undefined);
    expect(base.notifyMainLoaded).toHaveBeenCalledWith('Main', 'https://example.test/main', 'Provider One', undefined);
    expect(base.sendToSlot).toHaveBeenCalledWith(2, 'Second', 'https://example.test/second', 'Provider Two', undefined);
  });

  it('round-trips main and secondary identities through storage and restore', async () => {
    const identifier = fc.stringMatching(/^[a-zA-Z0-9_-]{1,32}$/);
    const identity = fc.record({ sourceId: identifier, streamId: identifier });
    await fc.assert(fc.asyncProperty(identity, identity, async (main, secondary) => {
      const layout = mount();
      const mainArgs = ['Main', 'https://example.test/main', 'Provider One', main] as const;
      const secondaryArgs = [2, 'Second', 'https://example.test/second', 'Provider Two', secondary] as const;
      layout.notifyMainLoaded(...mainArgs);
      await layout.sendToSlot(...secondaryArgs);

      const saved: SavedLayoutState = JSON.parse(stored!).savedLayoutState;
      expect(saved.mainChannel.identity).toEqual(main);
      expect(saved.slots[0].identity).toEqual(secondary);

      const onLoadMainChannel = vi.fn();
      const pending = mount(onLoadMainChannel).restoreLayoutState(saved);
      await vi.runAllTimersAsync();
      await pending;
      expect(onLoadMainChannel).toHaveBeenCalledWith(...mainArgs);
      expect(base.notifyMainLoaded).toHaveBeenLastCalledWith(...mainArgs);
      expect(base.sendToSlot).toHaveBeenLastCalledWith(...secondaryArgs);
    }));
  });

  it('persists the swapped identities and passes the new main identity to playback', async () => {
    const onLoadMainChannel = vi.fn();
    const layout = mount(onLoadMainChannel);
    const main = { sourceId: 'first', streamId: 'one' };
    const secondary = { sourceId: 'second', streamId: 'two' };
    const slot = { ...legacy.slots[0], identity: secondary };
    layout.notifyMainLoaded('Main', 'https://example.test/main', 'Provider One', main);
    await layout.swapWithMain(slot.id, [slot]);

    const saved: SavedLayoutState = JSON.parse(stored!).savedLayoutState;
    expect(saved.mainChannel.identity).toEqual(secondary);
    expect(saved.slots[0].identity).toEqual(main);
    expect(onLoadMainChannel).toHaveBeenCalledWith('Second', 'https://example.test/second', 'Provider Two', secondary);
  });
});
