// Regression: the native side renames a download whose file exists; the list must record that path.
import { describe, expect, it, vi } from 'vitest';
import { useDownloadStore, type DownloadItem } from '../downloadStore';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn().mockResolvedValue('D:/Film (2).mp4') }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));

const queued: DownloadItem = {
  id: 'a', title: 'Film', url: 'http://h/1.mp4', savePath: 'D:/Film.mp4', status: 'queued',
  progress: 0, bytesWritten: 0, totalBytes: null, speedBytes: 0, addedAt: 0,
};

describe('download save path', () => {
  it('records the path the backend picked', async () => {
    useDownloadStore.setState({ downloads: [queued] });
    await useDownloadStore.getState().processQueue();
    expect(useDownloadStore.getState().downloads[0].savePath).toBe('D:/Film (2).mp4');
  });
});
