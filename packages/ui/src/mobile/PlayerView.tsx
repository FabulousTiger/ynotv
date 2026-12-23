import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { setChannelFavorite } from '../db';
import { setAndroidVideoRect } from '../services/android-player';
import { useBackLayer } from './back';
import { ChannelList } from './ChannelList';
import { Icon, IconButton, Sheet } from './components';
import { countChannels, fetchChannelAt, useChannelList, useEnabledSourceIds, useDataVersion } from './data';
import { formatDuration, stepIndex } from './logic';
import { getTracks, playChannel, seekBy, selectTrack, stopPlayback, togglePause, usePlayerStatus, type Track } from './playback';
import { useMobileStore } from './store';

function useLandscape(): boolean {
  const q = () => typeof window !== 'undefined' && window.innerWidth > window.innerHeight;
  const [l, setL] = useState(q);
  useEffect(() => {
    const on = () => setL(q());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return l;
}

function TrackSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [tracks, setTracks] = useState<Track[]>([]);
  useEffect(() => { if (open) getTracks().then(setTracks); }, [open]);
  const audio = tracks.filter((t) => t.type === 'audio');
  const subs = tracks.filter((t) => t.type === 'sub');
  const label = (t: Track, i: number) => [t.title, t.lang].filter(Boolean).join(' · ') || `Track ${i + 1}`;
  const choose = async (kind: 'audio' | 'sub', id: number) => { await selectTrack(kind, id); onClose(); };
  return (
    <Sheet open={open} onClose={onClose} title="Audio and subtitles">
      <div className="m-section-title">Audio</div>
      {audio.length === 0 && <div className="m-list-item m-dim">No audio tracks reported</div>}
      {audio.map((t, i) => (
        <button type="button" key={`a${t.id}`} className={`m-list-item${t.selected ? ' m-active' : ''}`} onClick={() => choose('audio', t.id)}>{label(t, i)}</button>
      ))}
      <div className="m-section-title">Subtitles</div>
      <button type="button" className="m-list-item" onClick={() => choose('sub', 0)}>Off</button>
      {subs.map((t, i) => (
        <button type="button" key={`s${t.id}`} className={`m-list-item${t.selected ? ' m-active' : ''}`} onClick={() => choose('sub', t.id)}>{label(t, i)}</button>
      ))}
    </Sheet>
  );
}

/** Player: video on top with the list below in portrait, full screen in landscape. */
export function PlayerView() {
  const playing = useMobileStore((s) => s.playing);
  const landscape = useLandscape();
  const { status, error } = usePlayerStatus();
  const sourceIds = useEnabledSourceIds();
  const [controls, setControls] = useState(true);
  const [tracksOpen, setTracksOpen] = useState(false);
  const [fav, setFav] = useState(false);
  const video = useRef<HTMLDivElement>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const filter = playing?.filter;
  const list = useChannelList(playing?.kind === 'live' && filter ? filter : null, sourceIds);
  useDataVersion();

  useBackLayer(!!playing, () => { stopPlayback(); });

  useEffect(() => { setFav(!!playing?.channel?.is_favorite); }, [playing?.channel]);

  useEffect(() => {
    document.documentElement.classList.toggle('m-playing', !!playing);
    return () => document.documentElement.classList.remove('m-playing');
  }, [playing]);

  // Keep the native video surface over our transparent video box.
  useLayoutEffect(() => {
    if (!playing) { setAndroidVideoRect(null); return; }
    const place = () => {
      const r = video.current?.getBoundingClientRect();
      setAndroidVideoRect(landscape || !r ? null : { top: r.top, left: r.left, width: r.width, height: r.height });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [playing, landscape]);

  const poke = () => {
    setControls(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setControls(false), 4000);
  };
  useEffect(() => { if (playing) poke(); return () => { if (hideTimer.current) clearTimeout(hideTimer.current); }; }, [playing]);

  if (!playing) return null;

  const zap = async (delta: number) => {
    if (!filter || !sourceIds || playing.index === undefined) return;
    const total = await countChannels(filter, sourceIds);
    const next = stepIndex(playing.index, delta, total);
    if (next < 0) return;
    const ch = await fetchChannelAt(filter, sourceIds, next);
    if (ch) playChannel(ch, filter, next);
    poke();
  };

  const toggleFav = async () => {
    const ch = playing.channel;
    if (!ch) return;
    const ok = await setChannelFavorite(ch.stream_id, !fav);
    if (ok !== false) { setFav(!fav); useMobileStore.getState().bumpData(); }
  };

  const seekable = status.duration > 0;
  return (
    <div className={`m-player${landscape ? ' m-player-land' : ''}`}>
      <div ref={video} className="m-video" onClick={poke}>
        {(status.pausedForCache || (!status.playing && status.position === 0 && !error)) && <div className="m-spinner" aria-label="Loading" />}
        {error && <div className="m-player-error">{error}</div>}
        {controls && (
          <div className="m-controls" onClick={(e) => e.stopPropagation()}>
            <div className="m-controls-top">
              <IconButton icon="close" label="Close player" onClick={() => stopPlayback()} />
              <div className="m-controls-title">
                <div>{playing.title}</div>
                {playing.subtitle && <div className="m-dim">{playing.subtitle}</div>}
              </div>
              {playing.channel && <IconButton icon={fav ? 'star' : 'starOutline'} label={fav ? 'Remove favourite' : 'Add favourite'} onClick={toggleFav} active={fav} />}
              <IconButton icon="tracks" label="Audio and subtitles" onClick={() => setTracksOpen(true)} />
            </div>
            <div className="m-controls-mid">
              {playing.kind === 'live' && <IconButton icon="up" label="Previous channel" onClick={() => zap(-1)} size={32} />}
              <IconButton icon="back10" label="Back 10 seconds" onClick={() => { seekBy(-10); poke(); }} size={32} />
              <button type="button" className="m-play-btn" aria-label={status.playing ? 'Pause' : 'Play'} onClick={() => { togglePause(); poke(); }}>
                <Icon name={status.playing ? 'pause' : 'play'} size={40} />
              </button>
              <IconButton icon="fwd10" label="Forward 10 seconds" onClick={() => { seekBy(10); poke(); }} size={32} />
              {playing.kind === 'live' && <IconButton icon="down" label="Next channel" onClick={() => zap(1)} size={32} />}
            </div>
            <div className="m-controls-bottom">
              <span>{formatDuration(status.position)}</span>
              {seekable ? (
                <input className="m-seek" type="range" min={0} max={Math.floor(status.duration)} value={Math.floor(status.position)}
                  aria-label="Position" onChange={(e) => { seekBy(Number(e.target.value) - status.position); poke(); }} />
              ) : <span className="m-live-badge">LIVE</span>}
              {seekable && <span>{formatDuration(status.duration)}</span>}
            </div>
          </div>
        )}
      </div>
      {!landscape && (
        <div className="m-player-below">
          {playing.kind === 'live' && filter ? <ChannelList list={list} filter={filter} /> : (
            <div className="m-player-info">
              <h2>{playing.title}</h2>
              {playing.subtitle && <p className="m-dim">{playing.subtitle}</p>}
              <p className="m-dim">Turn the phone for full screen.</p>
            </div>
          )}
        </div>
      )}
      <TrackSheet open={tracksOpen} onClose={() => setTracksOpen(false)} />
    </div>
  );
}
