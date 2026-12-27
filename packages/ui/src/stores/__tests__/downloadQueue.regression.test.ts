// A queued item must start once, and not at all if it is canceled while its URL resolves.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { useDownloadStore, type DownloadItem } from '../downloadStore';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (command: string) => {
    if (command === 'cancel_download') throw new Error('Download not found');
    return undefined;
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock('../../services/stream-resolver', () => ({ resolvePlayUrl: async () => ({ url: 'http://h/fresh.mkv' }) }));

const item: DownloadItem = {
  id: 'q', title: 'Film', url: 'http://h/1.mkv', savePath: 'D:/Film.mkv', status: 'queued',
  progress: 0, bytesWritten: 0, totalBytes: null, speedBytes: 0, addedAt: 0,
  sourceId: 's', directUrl: 'stalker_1',
};

const starts = () => vi.mocked(invoke).mock.calls.filter(([command]) => command === 'download_media');

describe('processQueue while the URL resolves', () => {
  beforeEach(() => {
    vi.mocked(invoke).mockClear();
    useDownloadStore.setState({ downloads: [{ ...item }] });
  });

  it('starts the item once when called twice', async () => {
    const { processQueue } = useDownloadStore.getState();
    await Promise.all([processQueue(), processQueue()]);
    expect(starts()).toHaveLength(1);
  });

  it('does not start an item canceled meanwhile', async () => {
    const running = useDownloadStore.getState().processQueue();
    await useDownloadStore.getState().cancelDownload('q');
    await running;
    expect(starts()).toHaveLength(0);
    expect(useDownloadStore.getState().downloads[0].status).toBe('canceled');
  });
});
