// Android player: drives tauri-video-plugin (Media3) behind a full-window
// <video> element and reports the same `mpv-*` events the desktop engines
// emit, so the existing playback hooks keep working (docs/ANDROID.md).
import type { VideoClient, VideoController } from '@get-air/video-tauri';

export function isAndroid(ua: string = typeof navigator !== 'undefined' ? navigator.userAgent : ''): boolean {
    return /\bAndroid\b/i.test(ua);
}

export interface PlayerStatus {
    playing: boolean;
    volume: number;
    muted: boolean;
    position: number;
    duration: number;
    pausedForCache: boolean;
    coreIdle: boolean;
    eofReached: boolean;
    videoFormat: string | null;
    videoTrackId: number | false | null;
}

export interface ElementState {
    paused: boolean;
    ended: boolean;
    volume: number;
    muted: boolean;
    currentTime: number;
    duration: number;
    readyState: number;
}

// HTMLMediaElement.HAVE_FUTURE_DATA: enough data to keep playing.
const HAVE_FUTURE_DATA = 3;

/** Map the media element (and controller extras) to the mpv status shape. */
export function toStatus(
    el: ElementState,
    opts: { loaded: boolean; mediaTime?: number; mediaDuration?: number; videoCodec?: string | null },
): PlayerStatus {
    const finite = (n: number | undefined) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0);
    const playing = opts.loaded && !el.paused && !el.ended;
    return {
        playing,
        volume: Math.round(Math.min(1, Math.max(0, el.volume)) * 100),
        muted: el.muted,
        position: finite(opts.mediaTime ?? el.currentTime),
        duration: finite(opts.mediaDuration ?? el.duration),
        pausedForCache: playing && el.readyState < HAVE_FUTURE_DATA,
        coreIdle: !opts.loaded,
        eofReached: el.ended,
        videoFormat: opts.videoCodec ?? null,
        videoTrackId: opts.videoCodec ? 1 : null,
    };
}

type Emit = (event: string, payload?: unknown) => Promise<void>;

let emitFn: Emit | null = null;
async function emit(event: string, payload?: unknown) {
    if (!emitFn) emitFn = (await import('@tauri-apps/api/event')).emit as Emit;
    await emitFn(event, payload);
}

let client: VideoClient | null = null;
let controller: VideoController | null = null;
let element: HTMLVideoElement | null = null;
let poll: ReturnType<typeof setInterval> | null = null;
let loadSeq = 0;
let endedSent = false;

function videoElement(): HTMLVideoElement {
    if (element) return element;
    const el = document.createElement('video');
    el.id = 'ynotv-android-video';
    el.setAttribute('playsinline', '');
    // The native SurfaceView sits under the transparent WebView; this element
    // only marks the video area for the plugin's layout tracking.
    el.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;z-index:-1;background:transparent;pointer-events:none;';
    try {
        const saved = parseInt(localStorage.getItem('ynotv_volume') ?? '', 10);
        if (!isNaN(saved)) el.volume = Math.min(100, Math.max(0, saved)) / 100;
    } catch { /* no saved volume */ }
    document.body.appendChild(el);
    element = el;
    return el;
}

/** Place the video in part of the window (portrait player); null = full window. */
export function setAndroidVideoRect(rect: { top: number; left: number; width: number; height: number } | null) {
    const s = videoElement().style;
    if (!rect) {
        s.top = '0'; s.left = '0'; s.width = '100vw'; s.height = '100vh';
        return;
    }
    s.top = `${rect.top}px`; s.left = `${rect.left}px`; s.width = `${rect.width}px`; s.height = `${rect.height}px`;
}

async function videoClient(): Promise<VideoClient> {
    if (!client) {
        const { createTauriVideoClient } = await import('@get-air/video-tauri');
        client = createTauriVideoClient();
    }
    return client;
}

function currentStatus(): PlayerStatus {
    const el = videoElement();
    const c = controller;
    const video = c?.tracks.find(t => t.kind === 'video' && t.selected);
    return toStatus(el, {
        loaded: !!c,
        mediaTime: c?.playbackQuality().mediaTimeSeconds,
        mediaDuration: c?.media.live ? 0 : c?.media.durationSeconds,
        videoCodec: video?.codec ?? null,
    });
}

function startPolling() {
    if (poll) return;
    poll = setInterval(() => {
        const status = currentStatus();
        emit('mpv-status', status).catch(() => {});
        if (status.eofReached && !endedSent) {
            endedSent = true;
            emit('mpv-end-file', { reason: 'eof', position: status.position, duration: status.duration }).catch(() => {});
            emit('mpv-stream-ended').catch(() => {});
        }
    }, 500);
}

function errorText(e: unknown): string {
    if (typeof e === 'string') return e;
    if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message);
    return String(e);
}

async function release() {
    const c = controller;
    controller = null;
    if (c) await c.destroy().catch(() => {});
}

export const AndroidPlayer = {
    async init() {
        videoElement();
        startPolling();
        await emit('mpv-ready', true);
        return { success: true };
    },

    async load(url: string, userAgent?: string): Promise<{ success: boolean; error?: string }> {
        const seq = ++loadSeq;
        endedSent = false;
        await release();
        try {
            const c = await (await videoClient()).attach(videoElement(), {
                source: userAgent ? { uri: url, userAgent } : url,
                backend: 'tauri',
                autoplay: true,
                deviceProfile: 'mobile',
            });
            if (seq !== loadSeq) {
                await c.destroy().catch(() => {});
                return { success: true };
            }
            controller = c;
            c.on('error', (ev) => {
                emit('mpv-error', errorText(ev.detail)).catch(() => {});
            });
            await c.play().catch(() => {});
            startPolling();
            await emit('mpv-file-loaded', true);
            return { success: true };
        } catch (e) {
            const msg = errorText(e);
            await emit('mpv-error', msg).catch(() => {});
            return { success: false, error: msg };
        }
    },

    async play() {
        await controller?.play();
    },
    async pause() {
        controller?.pause();
    },
    async resume() {
        await controller?.play();
    },
    async stop() {
        loadSeq++;
        await release();
        emit('mpv-status', currentStatus()).catch(() => {});
    },
    async seek(seconds: number) {
        if (controller && Number.isFinite(seconds)) await controller.seek(Math.max(0, seconds));
    },
    async setVolume(volume: number) {
        const v = Math.min(100, Math.max(0, volume)) / 100;
        if (controller) await controller.setVolume(v);
        else videoElement().volume = v;
    },
    async toggleMute() {
        const el = videoElement();
        el.muted = !el.muted;
    },
    async getTrackList() {
        const tracks = controller?.tracks ?? [];
        return tracks.map((t, i) => ({
            id: i + 1,
            type: t.kind === 'subtitle' ? 'sub' : t.kind,
            title: t.label,
            lang: t.language,
            selected: t.selected,
            codec: t.codec,
            nativeId: t.id,
        }));
    },
    async setTrack(kind: 'audio' | 'sub', id: number) {
        // Ids come from getTrackList (1-based index over all tracks); id <= 0 turns the kind off.
        const all = controller?.tracks ?? [];
        const native = kind === 'sub' ? 'subtitle' : 'audio';
        const match = all.find((t, i) => i + 1 === id && t.kind === native);
        await controller?.selectTrack(native, match?.id);
    },
};
