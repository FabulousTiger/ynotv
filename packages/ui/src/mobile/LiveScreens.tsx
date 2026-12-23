import React, { useEffect, useMemo, useState } from 'react';
import { getRecentChannels, onRecentChannelsUpdate } from '../utils/recentChannels';
import { ChannelList } from './ChannelList';
import { Icon, IconButton, Sheet, TopBar } from './components';
import { useCategories, useChannelList, useEnabledSourceIds, useSources } from './data';
import type { ChannelFilter } from './logic';
import { useMobileStore } from './store';

function useRecentIds(): string[] {
  const [ids, setIds] = useState(() => getRecentChannels().map((r) => r.streamId));
  useEffect(() => onRecentChannelsUpdate(() => setIds(getRecentChannels().map((r) => r.streamId))), []);
  return ids;
}

/** Picks the live list: all, favourites, recent, or one provider category. */
function CategorySheet({ open, onClose, guide }: { open: boolean; onClose: () => void; guide?: boolean }) {
  const sources = useSources();
  const sourceIds = useEnabledSourceIds();
  const cats = useCategories(sourceIds);
  const recent = useRecentIds();
  const setLiveFilter = useMobileStore((s) => s.setLiveFilter);
  const current = useMobileStore((s) => s.liveFilter);
  const [text, setText] = useState('');
  const multi = (sourceIds?.length ?? 0) > 1;
  const names = useMemo(() => new Map((sources ?? []).map((s) => [s.id, s.name])), [sources]);
  const pick = (f: ChannelFilter, label: string) => { setLiveFilter(f, label); onClose(); };
  const shown = text.trim() ? cats.filter((c) => c.name.toLowerCase().includes(text.trim().toLowerCase())) : cats;
  const isCat = (id: string) => current.kind === 'category' && current.categoryId === id;

  return (
    <Sheet open={open} onClose={onClose} title={guide ? 'Guide: choose a list' : 'Choose a list'}>
      <button type="button" className={`m-list-item${current.kind === 'all' ? ' m-active' : ''}`} onClick={() => pick({ kind: 'all' }, 'All channels')}>
        <Icon name="live" /> <span>All channels</span>
      </button>
      <button type="button" className={`m-list-item${current.kind === 'favorites' ? ' m-active' : ''}`} onClick={() => pick({ kind: 'favorites' }, 'Favourites')}>
        <Icon name="star" /> <span>Favourites</span>
      </button>
      <button type="button" className={`m-list-item${current.kind === 'ids' ? ' m-active' : ''}`} onClick={() => pick({ kind: 'ids', ids: recent }, 'Recent')}>
        <Icon name="sync" /> <span>Recent</span><span className="m-count">{recent.length}</span>
      </button>
      {cats.length > 12 && (
        <input className="m-input m-sheet-filter" placeholder="Filter categories" value={text} onChange={(e) => setText(e.target.value)} />
      )}
      {shown.map((c) => (
        <button type="button" key={c.category_id} className={`m-list-item${isCat(c.category_id) ? ' m-active' : ''}`}
          onClick={() => pick({ kind: 'category', categoryId: c.category_id, sourceId: c.source_id }, c.name)}>
          <span className="m-list-text">{c.name}{multi && <span className="m-dim"> · {names.get(c.source_id)}</span>}</span>
          {c.channel_count ? <span className="m-count">{c.channel_count}</span> : null}
        </button>
      ))}
    </Sheet>
  );
}

function NoSources() {
  const setTab = useMobileStore((s) => s.setTab);
  return (
    <div className="m-empty">
      <p>No playlists yet.</p>
      <button type="button" className="m-btn m-btn-primary" onClick={() => setTab('more')}>Add a playlist</button>
    </div>
  );
}

function LiveLike({ guide }: { guide?: boolean }) {
  const sourceIds = useEnabledSourceIds();
  const filter = useMobileStore((s) => s.liveFilter);
  const label = useMobileStore((s) => s.liveFilterLabel);
  const recent = useRecentIds();
  // The recent list follows playback while it is the selected list.
  const effective: ChannelFilter = filter.kind === 'ids' ? { kind: 'ids', ids: recent } : filter;
  const list = useChannelList(effective, sourceIds);
  const [pickOpen, setPickOpen] = useState(false);

  if (sourceIds && sourceIds.length === 0) return <><TopBar title={guide ? 'Guide' : 'Live TV'} /><NoSources /></>;
  return (
    <>
      <TopBar title={guide ? 'Guide' : 'Live TV'} />
      <button type="button" className="m-chip-bar" onClick={() => setPickOpen(true)}>
        <span className="m-chip-label">{label}</span>
        {list.total !== null && <span className="m-dim">{list.total.toLocaleString()}</span>}
        <Icon name="down" />
      </button>
      <ChannelList list={list} filter={effective} guide={guide}
        empty={filter.kind === 'favorites' ? 'No favourites yet. Long lists: use Search, then the star.' : filter.kind === 'ids' ? 'Nothing watched yet.' : 'No channels in this list.'} />
      <CategorySheet open={pickOpen} onClose={() => setPickOpen(false)} guide={guide} />
    </>
  );
}

export function LiveScreen() {
  return <LiveLike />;
}

export function GuideScreen() {
  return <LiveLike guide />;
}

export function SearchScreen() {
  const sourceIds = useEnabledSourceIds();
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQuery(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);
  const filter: ChannelFilter | null = query.length >= 2 ? { kind: 'search', text: query } : null;
  const list = useChannelList(filter, sourceIds);
  const setTab = useMobileStore((s) => s.setTab);
  const setVodSearch = useMobileStore((s) => s.setVodSearch);

  return (
    <>
      <div className="m-search-bar">
        <Icon name="search" />
        <input className="m-search-input" autoFocus type="search" placeholder="Search channels" value={text} onChange={(e) => setText(e.target.value)} />
        {text && <IconButton icon="close" label="Clear" onClick={() => setText('')} />}
      </div>
      {filter ? (
        <>
          <div className="m-search-meta">
            <span className="m-dim">{list.total === null ? 'Searching…' : `${list.total.toLocaleString()} channels`}</span>
            <button type="button" className="m-btn m-btn-text" onClick={() => { setVodSearch(query); setTab('vod'); }}>Search movies and series</button>
          </div>
          <ChannelList list={list} filter={filter} empty="No channels match." />
        </>
      ) : <div className="m-empty m-dim">Type at least two letters.</div>}
    </>
  );
}
