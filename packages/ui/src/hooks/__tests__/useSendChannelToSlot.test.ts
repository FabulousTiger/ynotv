import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { resolvePlayUrl } from '../../services/stream-resolver';
import { makeFallbackSlotChannel } from '../../services/slotTarget';
import { useSendChannelToSlot } from '../useSendChannelToSlot';
import type { LayoutMode } from '../useMultiview';

vi.mock('../../services/stream-resolver', () => ({ resolvePlayUrl: vi.fn() }));

const identity = { sourceId: 'provider', streamId: 'stream' };
const channel = { ...makeFallbackSlotChannel('Channel', 'raw stream', identity), alias: 'My Channel' };

function mount() {
  let layout: LayoutMode = '2x2';
  let sendChannelToSlot!: ReturnType<typeof useSendChannelToSlot>;
  const sendToSlot = vi.fn();
  function Harness() {
    sendChannelToSlot = useSendChannelToSlot({ getLayout: () => layout, sendToSlot }, null);
    return null;
  }
  renderToStaticMarkup(createElement(Harness));
  return { sendChannelToSlot, sendToSlot, switchLayout: (next: LayoutMode) => { layout = next; } };
}

beforeEach(() => {
  vi.resetAllMocks();
});

it('sends the resolved URL, provider name, and stable identity', async () => {
  vi.mocked(resolvePlayUrl).mockResolvedValue({ url: 'https://example.test/live', sourceName: 'Sports TV' });
  const { sendChannelToSlot, sendToSlot } = mount();

  await expect(sendChannelToSlot(3, channel)).resolves.toBe(true);
  expect(resolvePlayUrl).toHaveBeenCalledWith(identity.sourceId, channel.direct_url);
  expect(sendToSlot).toHaveBeenCalledWith(3, 'My Channel', 'https://example.test/live', 'Sports TV', identity);
});

it('drops a secondary send if the layout hides its slot during URL resolution', async () => {
  let finishResolving!: (value: Awaited<ReturnType<typeof resolvePlayUrl>>) => void;
  vi.mocked(resolvePlayUrl).mockReturnValue(new Promise(resolve => { finishResolving = resolve; }));
  const { sendChannelToSlot, sendToSlot, switchLayout } = mount();

  const pending = sendChannelToSlot(3, channel);
  switchLayout('pip');
  finishResolving({ url: 'https://example.test/live' });
  await expect(pending).resolves.toBe(false);
  expect(sendToSlot).not.toHaveBeenCalled();
});

it('never resolves or sends a stream for slot 1', async () => {
  const { sendChannelToSlot, sendToSlot } = mount();
  await expect(sendChannelToSlot(1, channel)).resolves.toBe(false);
  expect(resolvePlayUrl).not.toHaveBeenCalled();
  expect(sendToSlot).not.toHaveBeenCalled();
});
