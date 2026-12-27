import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
const getVersion = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invoke(...args),
  Channel: class {
    onmessage: unknown;
  },
}));
vi.mock('@tauri-apps/api/app', () => ({ getVersion: () => getVersion() }));
vi.mock('@tauri-apps/plugin-updater', () => ({
  Update: class {
    constructor(metadata: object) {
      Object.assign(this, metadata);
    }
  },
}));

import { checkForAppUpdate, checkForUpdatesSilent, installAppUpdate, resolveUpdateChannel } from './updater';

const saved = (updateChannel?: string) =>
  vi.stubGlobal('window', { storage: { getSettings: async () => ({ data: { updateChannel } }) } });

beforeEach(() => {
  invoke.mockReset().mockResolvedValue(null);
  getVersion.mockResolvedValue('2.6.1-beta.3');
});

describe('installing an update', () => {
  const update = { rid: 7, download: vi.fn(), install: vi.fn() } as never;

  it('goes through the app command, which holds the recording guard', async () => {
    const onEvent = vi.fn();
    expect(await installAppUpdate(update, onEvent)).toBeNull();
    expect(invoke).toHaveBeenCalledWith('install_update', { rid: 7, onEvent: expect.objectContaining({ onmessage: onEvent }) });
  });

  it('says why it was refused during a recording', async () => {
    invoke.mockRejectedValue('recording-active');
    expect(await installAppUpdate(update, vi.fn())).toBe('recordingActive');
    invoke.mockRejectedValue('disk full');
    expect(await installAppUpdate(update, vi.fn())).toBe('installFailed');
  });
});

describe('update channel', () => {
  it('defaults to preview for a beta build and stable otherwise', () => {
    expect(resolveUpdateChannel(undefined, '2.6.1-beta.3')).toBe('preview');
    expect(resolveUpdateChannel(undefined, '2.6.1')).toBe('stable');
    expect(resolveUpdateChannel('off', '2.6.1-beta.3')).toBe('off');
    expect(resolveUpdateChannel('stable', '2.6.1-beta.3')).toBe('stable');
    expect(resolveUpdateChannel('https://example.com', '2.6.1')).toBe('stable');
  });

  it('does not check on its own when off, but still does when asked', async () => {
    saved('off');
    await checkForUpdatesSilent();
    expect(invoke).not.toHaveBeenCalled();
    expect(await checkForAppUpdate()).toBeNull();
    expect(invoke).toHaveBeenCalledWith('check_for_update', { channel: 'preview' });
  });

  it('sends only the channel name and wraps the reply', async () => {
    saved('stable');
    invoke.mockResolvedValue({ rid: 7, version: '2.6.1' });
    expect(await checkForAppUpdate()).toMatchObject({ rid: 7, version: '2.6.1' });
    expect(invoke).toHaveBeenCalledWith('check_for_update', { channel: 'stable' });
  });
});
