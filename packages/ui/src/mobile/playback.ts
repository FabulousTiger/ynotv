// Playback for the touch UI through the shared bridge (Media3 on Android).
import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { Bridge } from '../services/tauri-bridge';
import { resolvePlayUrl } from '../services/stream-resolver';
import { addToRecentChannels } from '../utils/recentChannels';
import { useToastStore } from '../stores/toastStore';
import { recordEpisodeWatch, recordVodWatch, updateVodWatchProgress, type StoredChannel } from '../db';
import { useMobileStore, type NowPlaying } from './store';
import type { MobileChannel, ChannelFilter } from './logic';

let initDone: Promise<unknown> | null = null;
function ensureInit() {
  if (!initDone) initDone = Promise.resolve(Bridge.initMpv()).catch(() => {});
  return initDone;
}

export interface PlayerStatus {
  playing: boolean;
  position: number;
  duration: number;
  pausedForCache: boolean;
}

const EMPTY: PlayerStatus = { playing: false, position: 0, duration: 0, pausedForCache: false };
let lastStatus: PlayerStatus = EMPTY;
let lastError: string | null = null;
const subs = new Set<() => void>();
let listening = false;

function startListening() {
  if (listening) return;
  listening = true;
  listen<PlayerStatus>('mpv-status', (e) => {
    lastStatus = { ...EMPTY, ...(e.payload ?? {}) };
    subs.forEach((s) => s());
  }).catch(() => {});
  listen<string>('mpv-error', (e) => {
    lastError = String(e.payload ?? 'Playback error');
    subs.forEach((s) => s());
  }).catch(() => {});
}

export function usePlayerStatus(): { status: PlayerStatus; error: string | null } {
  const [, setTick] = useState(0);
  useEffect(() => {
    startListening();
    const s = () => setTick((t) => t + 1);
    subs.add(s);
    return () => { subs.delete(s); };
  }, []);
  return { status: lastStatus, error: lastError };
}

async function load(url: string, userAgent?: string): Promise<boolean> {
  await ensureInit();
  startListening();
  lastError = null;
  lastStatus = EMPTY;
  const res: any = await Bridge.loadVideo(url, userAgent);
  if (res && res.success === false) {
    useToastStore.getState().addToast(res.error || 'Could not play this stream', 'error');
    return false;
  }
  return true;
}

export async function playChannel(channel: MobileChannel, filter?: ChannelFilter, index?: number) {
  const now: NowPlaying = { kind: 'live', title: channel.name, channel, filter, index };
  useMobileStore.getState().setPlaying(now);
  try {
    const resolved = await resolvePlayUrl(channel.source_id, channel.direct_url);
    await load(resolved.url, resolved.userAgent);
    addToRecentChannels(channel as unknown as StoredChannel).catch(() => {});
  } catch (e) {
    useToastStore.getState().addToast(e instanceof Error ? e.message : 'Could not open this channel', 'error');
  }
}

export interface VodItem {
  kind: 'movie' | 'episode';
  mediaId: string;
  sourceId: string;
  title: string;
  url: string;
  poster?: string | null;
  startAt?: number;
  series?: { seriesId: string; season: number; episode: number; episodeTitle: string };
}

let progressTimer: ReturnType<typeof setInterval> | null = null;

function stopProgress() {
  if (progressTimer) clearInterval(progressTimer);
  progressTimer = null;
}

/** Save the position every 10 s so movies and episodes resume where they stopped. */
function trackProgress(item: VodItem) {
  stopProgress();
  progressTimer = setInterval(() => {
    const { position, duration } = lastStatus;
    if (position <= 0) return;
    if (item.series) {
      recordEpisodeWatch(item.mediaId, item.series.seriesId, item.sourceId, item.series.season, item.series.episode, item.series.episodeTitle, position, duration).catch(() => {});
      updateVodWatchProgress(item.series.seriesId, 'series', position, duration, item.sourceId, item.title, item.poster ?? undefined).catch(() => {});
    } else {
      updateVodWatchProgress(item.mediaId, 'movie', position, duration, item.sourceId, item.title, item.poster ?? undefined).catch(() => {});
    }
  }, 10_000);
}

export async function playVod(item: VodItem) {
  useMobileStore.getState().setPlaying({ kind: 'vod', title: item.title, subtitle: item.series?.episodeTitle });
  try {
    const resolved = await resolvePlayUrl(item.sourceId, item.url);
    if (!(await load(resolved.url, resolved.userAgent))) return;
    if (item.series) {
      recordVodWatch(item.series.seriesId, 'series', item.sourceId, item.title, item.poster ?? undefined, item.series.season, item.series.episode, item.series.episodeTitle).catch(() => {});
    } else {
      recordVodWatch(item.mediaId, 'movie', item.sourceId, item.title, item.poster ?? undefined).catch(() => {});
    }
    if (item.startAt && item.startAt > 0) {
      const target = item.startAt;
      // Seek once the stream reports a duration (seeking earlier is ignored).
      let tries = 0;
      const t = setInterval(() => {
        tries++;
        if (lastStatus.duration > 0 || tries > 40) {
          clearInterval(t);
          Bridge.seek(target).catch(() => {});
        }
      }, 250);
    }
    trackProgress(item);
  } catch (e) {
    useToastStore.getState().addToast(e instanceof Error ? e.message : 'Could not open this video', 'error');
  }
}

export async function stopPlayback() {
  stopProgress();
  useMobileStore.getState().setPlaying(null);
  await Bridge.stop().catch(() => {});
}

export function togglePause() {
  return lastStatus.playing ? Bridge.pause() : Bridge.resume();
}

export function seekBy(seconds: number) {
  const target = Math.max(0, lastStatus.position + seconds);
  return Bridge.seek(lastStatus.duration > 0 ? Math.min(target, lastStatus.duration - 1) : target);
}

export interface Track {
  id: number;
  type: string;
  title?: string;
  lang?: string;
  selected?: boolean;
}

export async function getTracks(): Promise<Track[]> {
  try {
    return ((await Bridge.getTrackList()) ?? []) as Track[];
  } catch {
    return [];
  }
}

export function selectTrack(kind: 'audio' | 'sub', id: number) {
  return kind === 'audio' ? Bridge.setAudioTrack(id) : Bridge.setSubtitleTrack(id, { userInitiated: true });
}
