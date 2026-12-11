import type { ConnectionManager } from './connectionManager';

export function reserveMainPlayback(
  manager: ConnectionManager,
  providerId: string | undefined,
  streamId: string | undefined,
  withoutLease: boolean,
) {
  if (withoutLease) return undefined;
  const provider = providerId || 'unknown';
  const previous = manager.getPlayback('main');
  if (previous?.providerId === provider && previous.streamId === streamId) return previous;
  return manager.acquirePlayback(provider, 'main', streamId).lease;
}

export function shouldHandleEnd(currentLoadId: number, eventLoadId: number | undefined): boolean {
  return eventLoadId !== undefined && currentLoadId === eventLoadId;
}

/**
 * What a native end/error event does: lease bookkeeping trusts only events of the current started
 * load, but retry/failover must still run for a live stream that fails before mpv reports file-loaded.
 */
export function endEventPolicy(
  currentLoadId: number,
  eventLoadId: number | undefined,
  live: boolean | undefined,
): { releaseLease: boolean; handleFailure: boolean } {
  return { releaseLease: shouldHandleEnd(currentLoadId, eventLoadId), handleFailure: live === true };
}

export function isRetryInProgress(retrying: boolean, failingOver: boolean, willRecover: boolean): boolean {
  return retrying || failingOver || willRecover;
}

export function releaseAfterReplacement(accepted: boolean, releasePrevious?: () => void): void {
  if (accepted) releasePrevious?.();
}
