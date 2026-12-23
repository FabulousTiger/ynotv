// Regression (audit S4): giving up a paused download must not delete a finished file of the same name.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { useDownloadStore, type DownloadItem } from '../downloadStore';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));

const item = (over: Partial<DownloadItem>): DownloadItem => ({
  id: 'a', title: 'Film', url: 'http://h/1.mkv', savePath: 'D:/Film.mkv', status: 'paused',
  progress: 0, bytesWritten: 0, totalBytes: null, speedBytes: 0, addedAt: 0, ...over,
});

const deleted = () => vi.mocked(invoke).mock.calls
  .filter(([command]) => command === 'delete_download_file')
  .map(([, args]) => (args as { path: string }).path);

const giveUp = [
  ['Clear Queue', () => useDownloadStore.getState().clearQueue()],
  ['Cancel', () => useDownloadStore.getState().cancelDownload('a')],
] as const;

describe.each(giveUp)('%s on a paused download', (_name, run) => {
  beforeEach(() => vi.mocked(invoke).mockClear());

  const after = async (...downloads: DownloadItem[]) => {
    useDownloadStore.setState({ downloads });
    await run();
    return deleted();
  };

  it('deletes nothing when the download never wrote', async () => {
    expect(await after(item({}))).toEqual([]);
  });

  it('deletes the partial file it wrote', async () => {
    expect(await after(item({ bytesWritten: 10 }))).toEqual(['D:/Film.mkv']);
  });

  it('keeps a file that another download finished at the same path', async () => {
    const finished = item({ id: 'b', status: 'completed', progress: 100 });
    expect(await after(item({ bytesWritten: 10 }), finished)).toEqual([]);
  });

  it('deletes only the temporary files of an HLS to MKV download', async () => {
    expect(await after(item({ url: 'http://h/1.m3u8', progress: 40 })))
      .toEqual(['D:/Film.mkv.temp.ts', 'D:/Film.mkv.temp.ts.part']);
  });

  it('deletes only the .part files of another HLS download', async () => {
    expect(await after(item({ url: 'http://h/1.m3u8', savePath: 'D:/Film.mp4', progress: 40 })))
      .toEqual(['D:/Film.mp4.part', 'D:/Film.mp4.ytdl']);
  });
});
