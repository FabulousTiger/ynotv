import { describe, expect, it, vi } from 'vitest';
import { createConnectionManager } from '../connectionManager';
import { endEventPolicy, isRetryInProgress, releaseAfterReplacement, reserveMainPlayback, shouldHandleEnd } from '../playbackLeaseLifecycle';

describe('playback lease lifecycle', () => {
  it('still runs failure handling for a live stream that fails before file-loaded (no event load id)', () => {
    expect(endEventPolicy(3, undefined, true)).toEqual({ releaseLease: false, handleFailure: true });
  });

  it('does not release the lease for an event of an older load, but still handles a live failure', () => {
    expect(endEventPolicy(3, 2, true)).toEqual({ releaseLease: false, handleFailure: true });
    expect(endEventPolicy(3, 3, true)).toEqual({ releaseLease: true, handleFailure: true });
  });

  it('never runs live failure handling for VOD or when no load is tracked', () => {
    expect(endEventPolicy(3, 3, false)).toEqual({ releaseLease: true, handleFailure: false });
    expect(endEventPolicy(3, undefined, undefined)).toEqual({ releaseLease: false, handleFailure: false });
  });

  it('handles only an end attributed to the current started load', () => {
    expect(shouldHandleEnd(2, 1)).toBe(false);
    expect(shouldHandleEnd(2, undefined)).toBe(false);
    expect(shouldHandleEnd(2, 2)).toBe(true);
  });

  it('holds the lease during retries, failover, and the end that starts recovery', () => {
    expect(isRetryInProgress(true, false, false)).toBe(true);
    expect(isRetryInProgress(false, true, false)).toBe(true);
    expect(isRetryInProgress(false, false, true)).toBe(true);
    expect(isRetryInProgress(false, false, false)).toBe(false);
  });

  it('releases the previous lease only after the replacement is accepted', () => {
    const release = vi.fn();
    releaseAfterReplacement(false, release);
    expect(release).not.toHaveBeenCalled();
    releaseAfterReplacement(true, release);
    expect(release).toHaveBeenCalledOnce();
  });

  it('reserves provider playback while leaving YouTube trailers unleased', () => {
    const manager = createConnectionManager({ limitFor: () => 1 });
    const live = reserveMainPlayback(manager, 'provider', 'live', false);
    expect(live).toBe(manager.getPlayback('main'));
    expect(reserveMainPlayback(manager, 'provider', 'trailer', true)).toBeUndefined();
    expect(manager.getPlayback('main')).toBe(live);
    releaseAfterReplacement(true, live?.release);
    expect(manager.getPlayback('main')).toBeUndefined();
    expect(reserveMainPlayback(manager, 'provider', 'vod', false)).toMatchObject({ streamId: 'vod' });
  });
});
