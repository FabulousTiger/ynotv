import { describe, expect, it } from 'vitest';
import { isAndroid, toStatus, type ElementState } from '../android-player';

const el = (over: Partial<ElementState> = {}): ElementState => ({
    paused: false,
    ended: false,
    volume: 0.5,
    muted: false,
    currentTime: 12.5,
    duration: 3600,
    readyState: 4,
    ...over,
});

describe('isAndroid', () => {
    it('detects Android WebView user agents only', () => {
        expect(isAndroid('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 wv')).toBe(true);
        expect(isAndroid('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/131')).toBe(false);
        expect(isAndroid('Mozilla/5.0 (X11; Linux x86_64)')).toBe(false);
    });
});

describe('toStatus', () => {
    it('maps a playing VOD element to the mpv status shape', () => {
        expect(toStatus(el(), { loaded: true, videoCodec: 'avc1' })).toEqual({
            playing: true,
            volume: 50,
            muted: false,
            position: 12.5,
            duration: 3600,
            pausedForCache: false,
            coreIdle: false,
            eofReached: false,
            videoFormat: 'avc1',
            videoTrackId: 1,
        });
    });

    it('reports live streams (infinite duration) as duration 0', () => {
        expect(toStatus(el({ duration: Infinity }), { loaded: true }).duration).toBe(0);
    });

    it('prefers controller media time and duration over the element', () => {
        const s = toStatus(el(), { loaded: true, mediaTime: 99, mediaDuration: 120 });
        expect([s.position, s.duration]).toEqual([99, 120]);
    });

    it('is idle and not playing before a stream is loaded', () => {
        const s = toStatus(el(), { loaded: false });
        expect(s.playing).toBe(false);
        expect(s.coreIdle).toBe(true);
        expect(s.videoTrackId).toBeNull();
    });

    it('flags buffering while playing without enough data', () => {
        expect(toStatus(el({ readyState: 2 }), { loaded: true }).pausedForCache).toBe(true);
        expect(toStatus(el({ readyState: 2, paused: true }), { loaded: true }).pausedForCache).toBe(false);
    });

    it('reports end of file and clamps volume', () => {
        const s = toStatus(el({ ended: true, volume: 3, currentTime: NaN }), { loaded: true });
        expect(s.eofReached).toBe(true);
        expect(s.playing).toBe(false);
        expect(s.volume).toBe(100);
        expect(s.position).toBe(0);
    });
});
