import { Update, type DownloadEvent } from '@tauri-apps/plugin-updater';
import { invoke, Channel } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';

export type UpdateChannel = 'off' | 'stable' | 'preview';

/** The saved choice, else preview for a beta build and stable for any other. */
export function resolveUpdateChannel(saved: unknown, version: string): UpdateChannel {
  if (saved === 'off' || saved === 'stable' || saved === 'preview') return saved;
  return version.includes('-beta') ? 'preview' : 'stable';
}

export async function getUpdateChannel(): Promise<UpdateChannel> {
  let saved: unknown;
  try {
    saved = (await window.storage?.getSettings())?.data?.updateChannel;
  } catch (error) {
    console.warn('[Updater] Could not read the update setting:', error);
  }
  return resolveUpdateChannel(saved, await getVersion());
}

async function checkChannel(channel: 'stable' | 'preview'): Promise<Update | null> {
  const metadata = await invoke<ConstructorParameters<typeof Update>[0] | null>('check_for_update', { channel });
  return metadata ? new Update(metadata) : null;
}

/** Check asked for by the user: with updates off it still looks, on the version's own channel. */
export async function checkForAppUpdate(): Promise<Update | null> {
  const channel = await getUpdateChannel();
  return checkChannel(
    channel === 'off' ? (resolveUpdateChannel(undefined, await getVersion()) as 'stable' | 'preview') : channel
  );
}

/** Downloads and installs the update; returns the message key of a failure, else null. */
export async function installAppUpdate(
  update: Update,
  onEvent: (event: DownloadEvent) => void
): Promise<'recordingActive' | 'installFailed' | null> {
  try {
    const channel = new Channel<DownloadEvent>();
    channel.onmessage = onEvent;
    // Not `update.install()`: the app command refuses while a recording runs
    await invoke('install_update', { rid: update.rid, onEvent: channel });
    return null;
  } catch (error) {
    console.error('[Updater] Failed to download/install update:', error);
    return String(error).includes('recording-active') ? 'recordingActive' : 'installFailed';
  }
}

// Global state to control the update modal
let updateModalOpen = false;
let updateModalCallback: ((open: boolean) => void) | null = null;
let pendingUpdateCheck = false;

/**
 * Register a callback to control the update modal visibility
 */
export function registerUpdateModal(callback: (open: boolean) => void) {
  updateModalCallback = callback;
}

/**
 * Show the update modal
 */
export function showUpdateModal() {
  updateModalOpen = true;
  updateModalCallback?.(true);
}

/**
 * Hide the update modal
 */
export function hideUpdateModal() {
  updateModalOpen = false;
  updateModalCallback?.(false);
}

/**
 * Check if update modal should be shown (for startup check)
 */
export function shouldShowUpdateModal(): boolean {
  return pendingUpdateCheck;
}

/**
 * Clear the pending update check flag
 */
export function clearPendingUpdateCheck() {
  pendingUpdateCheck = false;
}

/**
 * Trigger manual update check - opens the modal immediately
 */
export function checkForUpdates(): void {
  showUpdateModal();
}

/**
 * Silently check for updates on startup.
 * Sets a flag so the modal will be shown if an update is available.
 */
export async function checkForUpdatesSilent(): Promise<void> {
  try {
    const channel = await getUpdateChannel();
    if (channel === 'off') return;

    console.log('[Updater] Checking for updates (silent)...');

    const update = await checkChannel(channel);

    if (update === null) {
      console.log('[Updater] No update available');
      return;
    }

    console.log('[Updater] Update available:', update.version);

    // Set flag so App.tsx will show the modal
    pendingUpdateCheck = true;
    showUpdateModal();
  } catch (error) {
    console.error('[Updater] Failed to check for updates:', error);
  }
}
