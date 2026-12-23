import React, { useEffect, useMemo, useState } from 'react';
import { getSeriesEpisodes, getSeriesEpisodeProgress, getVodWatchProgress, getRecentlyWatched, type StoredEpisode, type VodWatchHistory } from '../db';
import { syncSeriesEpisodes } from '../db/sync';
import { useBackLayer } from './back';
import { Icon, IconButton, Logo, Sheet, TopBar, VirtualList } from './components';
import { loadSources, run, useDataVersion, useEnabledSourceIds, usePagedList } from './data';
import { buildVodCount, buildVodPage, resumePoint, formatDuration, type VodKind } from './logic';
import { playVod } from './playback';
import { useMobileStore } from './store';

interface VodRow {
  id: string;
  source_id: string;
  name: string;
  image?: string | null;
  year?: string | null;
  direct_url: string;
}

const COLS = 3;

function useVodCategories(kind: VodKind, sourceIds: string[] | null) {
  const [cats, setCats] = useState<Array<{ category_id: string; name: string }>>([]);
  const version = useDataVersion();
  useEffect(() => {
    if (!sourceIds?.length) { setCats([]); return; }
    run<{ category_id: string; name: string }>({
      sql: `/* mobile:vod_categories */ SELECT category_id, name FROM vodCategories WHERE type = ? AND source_id IN (${sourceIds.map(() => '?').join(', ')}) ORDER BY name COLLATE NOCASE`,
      params: [kind, ...sourceIds],
    }).then(setCats);
  }, [kind, sourceIds?.join('|'), version]);
  return cats;
}

async function resumeFor(kind: 'movie', id: string): Promise<number> {
  const p = await getVodWatchProgress(id, kind);
  return resumePoint(p?.progress_seconds, p?.total_duration);
}

function ContinueRow({ onSeries }: { onSeries: (row: VodRow) => void }) {
  const [items, setItems] = useState<VodWatchHistory[]>([]);
  const version = useDataVersion();
  const playing = useMobileStore((s) => s.playing);
  useEffect(() => { getRecentlyWatched(15).then(setItems).catch(() => {}); }, [version, playing]);
  if (!items.length) return null;
  return (
    <div className="m-continue">
      <div className="m-section-title">Continue watching</div>
      <div className="m-hscroll">
        {items.map((h) => (
          <button type="button" key={`${h.media_type}:${h.media_id}`} className="m-continue-item" onClick={async () => {
            if (h.media_type === 'series') {
              onSeries({ id: h.media_id, source_id: h.source_id, name: h.title, image: h.poster_url, direct_url: '' });
              return;
            }
            const rows = await run<VodRow>({ sql: '/* mobile:vod_movie_one */ SELECT stream_id AS id, source_id, name, stream_icon AS image, direct_url FROM vodMovies WHERE stream_id = ?', params: [h.media_id] });
            const m = rows[0];
            if (m) playVod({ kind: 'movie', mediaId: m.id, sourceId: m.source_id, title: m.name, url: m.direct_url, poster: m.image, startAt: resumePoint(h.progress_seconds, h.total_duration) });
          }}>
            <Logo src={h.poster_url} name={h.title} className="m-poster" />
            {h.total_duration ? <div className="m-progress"><div style={{ width: `${Math.min(100, Math.round(((h.progress_seconds ?? 0) / h.total_duration) * 100))}%` }} /></div> : null}
            <div className="m-poster-title">{h.title}</div>
            {h.media_type === 'series' && h.season_num ? <div className="m-dim m-small">S{h.season_num} E{h.episode_num}</div> : null}
          </button>
        ))}
      </div>
    </div>
  );
}

function SeriesDetail({ row, onClose }: { row: VodRow; onClose: () => void }) {
  useBackLayer(true, onClose);
  const [episodes, setEpisodes] = useState<StoredEpisode[] | null>(null);
  const [progress, setProgress] = useState<Map<string, { p: number; d: number }>>(new Map());
  const [season, setSeason] = useState<number | null>(null);
  const playing = useMobileStore((s) => s.playing);

  useEffect(() => {
    let live = true;
    (async () => {
      let eps = await getSeriesEpisodes(row.id);
      if (!eps.length) {
        const source = (await loadSources()).find((s) => s.id === row.source_id);
        if (source) { await syncSeriesEpisodes(source, row.id).catch(() => 0); eps = await getSeriesEpisodes(row.id); }
      }
      if (live) setEpisodes(eps);
    })();
    return () => { live = false; };
  }, [row.id, row.source_id]);

  useEffect(() => {
    getSeriesEpisodeProgress(row.id).then((h) => setProgress(new Map(h.map((e) => [e.episode_id, { p: e.progress_seconds ?? 0, d: e.total_duration ?? 0 }])))).catch(() => {});
  }, [row.id, playing]);

  const seasons = useMemo(() => [...new Set((episodes ?? []).map((e) => e.season_num))].sort((a, b) => a - b), [episodes]);
  const current = season ?? seasons[0] ?? null;
  const shown = (episodes ?? []).filter((e) => e.season_num === current).sort((a, b) => a.episode_num - b.episode_num);

  return (
    <div className="m-detail">
      <TopBar title={row.name} onBack={onClose} />
      <div className="m-detail-head">
        <Logo src={row.image} name={row.name} className="m-poster m-poster-lg" />
        <div>{row.year && <div className="m-dim">{row.year}</div>}<div className="m-dim">{episodes ? `${episodes.length} episodes` : 'Loading episodes…'}</div></div>
      </div>
      {seasons.length > 1 && (
        <div className="m-hscroll m-chips">
          {seasons.map((s) => <button type="button" key={s} className={`m-chip${s === current ? ' m-active' : ''}`} onClick={() => setSeason(s)}>Season {s}</button>)}
        </div>
      )}
      <div className="m-scroll">
        {shown.map((e) => {
          const pr = progress.get(e.id);
          const start = resumePoint(pr?.p, pr?.d);
          return (
            <button type="button" key={e.id} className="m-list-item m-episode" onClick={() => playVod({
              kind: 'episode', mediaId: e.id, sourceId: row.source_id, title: row.name, url: e.direct_url, poster: row.image, startAt: start,
              series: { seriesId: row.id, season: e.season_num, episode: e.episode_num, episodeTitle: e.title || `Episode ${e.episode_num}` },
            })}>
              <span className="m-ep-num">{e.episode_num}</span>
              <span className="m-list-text">{e.title || `Episode ${e.episode_num}`}{start > 0 && <span className="m-dim"> · resume {formatDuration(start)}</span>}</span>
              <Icon name="play" />
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function VodScreen() {
  const sourceIds = useEnabledSourceIds();
  const [kind, setKind] = useState<VodKind>('movie');
  const [category, setCategory] = useState<{ id: string; name: string } | null>(null);
  const vodSearch = useMobileStore((s) => s.vodSearch);
  const setVodSearch = useMobileStore((s) => s.setVodSearch);
  const [text, setText] = useState(vodSearch);
  const [pick, setPick] = useState(false);
  const [series, setSeries] = useState<VodRow | null>(null);
  const version = useDataVersion();
  const cats = useVodCategories(kind, sourceIds);
  useEffect(() => setText(vodSearch), [vodSearch]);
  useEffect(() => { const t = setTimeout(() => setVodSearch(text), 300); return () => clearTimeout(t); }, [text, setVodSearch]);

  const key = sourceIds ? `${kind}|${category?.id ?? ''}|${vodSearch}|${sourceIds.join(',')}` : null;
  // Rows of COLS posters; pages are fetched in poster units.
  const items = usePagedList<VodRow>(key,
    async () => {
      const r = await run<{ n: number }>(buildVodCount(kind, sourceIds ?? [], { categoryId: category?.id, text: vodSearch }));
      return Number(r[0]?.n ?? 0);
    },
    (offset, limit) => run<VodRow>(buildVodPage(kind, sourceIds ?? [], { categoryId: category?.id, text: vodSearch, offset, limit })),
    version,
    60);
  const rows = useMemo(() => ({
    resetKey: items.resetKey,
    total: items.total === null ? null : Math.ceil(items.total / COLS),
    get: (i: number) => [0, 1, 2].map((c) => items.get(i * COLS + c)),
    ensure: (a: number, b: number) => items.ensure(a * COLS, b * COLS + COLS - 1),
  }), [items.resetKey, items.total, items.get, items.ensure]);

  const open = async (r: VodRow) => {
    if (kind === 'series') { setSeries(r); return; }
    playVod({ kind: 'movie', mediaId: r.id, sourceId: r.source_id, title: r.name, url: r.direct_url, poster: r.image, startAt: await resumeFor('movie', r.id) });
  };

  if (series) return <SeriesDetail row={series} onClose={() => setSeries(null)} />;
  return (
    <>
      <TopBar title="Movies and series" />
      <div className="m-seg">
        <button type="button" className={kind === 'movie' ? 'm-active' : ''} onClick={() => { setKind('movie'); setCategory(null); }}>Movies</button>
        <button type="button" className={kind === 'series' ? 'm-active' : ''} onClick={() => { setKind('series'); setCategory(null); }}>Series</button>
      </div>
      <div className="m-vod-tools">
        <input className="m-input" type="search" placeholder={kind === 'movie' ? 'Search movies' : 'Search series'} value={text} onChange={(e) => setText(e.target.value)} />
        <button type="button" className="m-chip" onClick={() => setPick(true)}>{category?.name ?? 'All'} <Icon name="down" size={18} /></button>
      </div>
      {!vodSearch && !category && <ContinueRow onSeries={setSeries} />}
      <VirtualList list={rows} rowHeight={210} empty={sourceIds?.length === 0 ? 'Add a playlist first.' : 'Nothing here. VOD comes from Xtream and Stalker playlists.'}
        renderRow={(cells) => (
          <div className="m-poster-row">
            {(cells ?? []).map((r, i) => r ? (
              <button type="button" key={r.id} className="m-poster-cell" onClick={() => open(r)}>
                <Logo src={r.image} name={r.name} className="m-poster" />
                <div className="m-poster-title">{r.name}</div>
              </button>
            ) : <div key={i} className="m-poster-cell" />)}
          </div>
        )} />
      <Sheet open={pick} onClose={() => setPick(false)} title="Category">
        <button type="button" className={`m-list-item${!category ? ' m-active' : ''}`} onClick={() => { setCategory(null); setPick(false); }}>All</button>
        {cats.map((c) => (
          <button type="button" key={c.category_id} className={`m-list-item${category?.id === c.category_id ? ' m-active' : ''}`} onClick={() => { setCategory({ id: c.category_id, name: c.name }); setPick(false); }}>{c.name}</button>
        ))}
      </Sheet>
    </>
  );
}

export { IconButton };
