// Regression (audit B1): "playback wins" must free the provider connection before playback opens.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { createConnectionManager } from '../connectionManager';
import { probeSingleStream, probeStreamUserAgents } from '../stream-probe';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));

afterEach(() => {
  vi.useRealTimers();
  vi.mocked(invoke).mockReset();
});

describe('cancelling a one-off probe', () => {
  it.each([
    ['probe_single_stream', (signal: AbortSignal) => probeSingleStream('http://h/1', 'ua', 8, true, signal)],
    ['probe_stream_user_agents', (signal: AbortSignal) => probeStreamUserAgents('http://h/1', 'ua', 8, signal)],
  ])('tells the backend to drop %s', async (command, probe) => {
    let finish!: (value: unknown) => void;
    vi.mocked(invoke).mockImplementation((cmd) => (
      cmd === command ? new Promise((resolve) => { finish = resolve; }) : Promise.resolve()
    ));
    const controller = new AbortController();
    const pending = probe(controller.signal);
    const { probeId } = vi.mocked(invoke).mock.calls[0][1] as { probeId: string };
    expect(probeId).toBeTruthy();
    controller.abort();
    expect(invoke).toHaveBeenCalledWith('cancel_single_probe', { probeId });
    finish({});
    await pending;
  });
});

describe('whenDrained', () => {
  const preempting = (pending: Promise<void>) => {
    const manager = createConnectionManager({ limitFor: () => 1 });
    manager.tryAcquireProbe('a', () => pending);
    manager.acquirePlayback('a', 'main');
    return manager;
  };

  it('resolves once the preempted probe has finished', async () => {
    let finish!: () => void;
    const manager = preempting(new Promise<void>((resolve) => { finish = resolve; }));
    const ready = vi.fn();
    void manager.whenDrained('a')!.then(ready);
    await Promise.resolve();
    expect(ready).not.toHaveBeenCalled();
    finish();
    await vi.waitFor(() => expect(ready).toHaveBeenCalled());
    expect(manager.whenDrained('a')).toBeUndefined();
  });

  it('gives up after two seconds so a hung probe cannot block playback', async () => {
    vi.useFakeTimers();
    const manager = preempting(new Promise<void>(() => {}));
    const ready = vi.fn();
    void manager.whenDrained('a')!.then(ready);
    await vi.advanceTimersByTimeAsync(1999);
    expect(ready).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(ready).toHaveBeenCalled();
  });
});
