import React, { useEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useBackLayer } from './back';
import { formatClock, progressPct, type MobileChannel, type ProgramSlot } from './logic';
import type { PagedList } from './data';

const ICONS: Record<string, string> = {
  live: 'M21 6h-7.59l3.29-3.29L16 2l-4 4-4-4-.71.71L10.59 6H3a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h18a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2zm0 14H3V8h18v12z',
  guide: 'M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z',
  vod: 'M18 4l2 4h-3l-2-4h-2l2 4h-3l-2-4H8l2 4H7L5 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V4h-4z',
  search: 'M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z',
  more: 'M3 18h18v-2H3v2zm0-5h18v-2H3v2zm0-7v2h18V6H3z',
  play: 'M8 5v14l11-7z',
  pause: 'M6 19h4V5H6v14zm8-14v14h4V5h-4z',
  back10: 'M11.99 5V1l-5 5 5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6h-2c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z',
  fwd10: 'M18 13c0 3.31-2.69 6-6 6s-6-2.69-6-6 2.69-6 6-6v4l5-5-5-5v4c-4.42 0-8 3.58-8 8s3.58 8 8 8 8-3.58 8-8h-2z',
  up: 'M7.41 15.41L12 10.83l4.59 4.58L18 14l-6-6-6 6z',
  down: 'M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6z',
  close: 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
  star: 'M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z',
  starOutline: 'M22 9.24l-7.19-.62L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21 12 17.27 18.18 21l-1.63-7.03L22 9.24zM12 15.4l-3.76 2.27 1-4.28-3.32-2.88 4.38-.38L12 6.1l1.71 4.04 4.38.38-3.32 2.88 1 4.28L12 15.4z',
  tracks: 'M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zM4 12h4v2H4v-2zm10 6H4v-2h10v2zm6 0h-4v-2h4v2zm0-4H10v-2h10v2z',
  arrowBack: 'M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z',
  chevron: 'M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z',
  add: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z',
  sync: 'M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46A7.93 7.93 0 0 0 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74A7.93 7.93 0 0 0 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z',
  trash: 'M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z',
  fullscreen: 'M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z',
};

export function Icon({ name, size = 24 }: { name: keyof typeof ICONS | string; size?: number }) {
  return (
    <svg className="m-icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d={ICONS[name] ?? ''} fill="currentColor" />
    </svg>
  );
}

export function IconButton({ icon, label, onClick, active, size }: { icon: string; label: string; onClick: () => void; active?: boolean; size?: number }) {
  return (
    <button type="button" className={`m-icon-btn${active ? ' m-active' : ''}`} aria-label={label} title={label} onClick={onClick}>
      <Icon name={icon} size={size} />
    </button>
  );
}

export function TopBar({ title, onBack, actions }: { title: React.ReactNode; onBack?: () => void; actions?: React.ReactNode }) {
  return (
    <header className="m-topbar">
      {onBack && <IconButton icon="arrowBack" label="Back" onClick={onBack} />}
      <h1 className="m-topbar-title">{title}</h1>
      <div className="m-topbar-actions">{actions}</div>
    </header>
  );
}

export function Logo({ src, name, className = 'm-logo' }: { src?: string | null; name: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) {
    return <div className={`${className} m-logo-fallback`}>{name.trim().slice(0, 2).toUpperCase()}</div>;
  }
  return <img className={className} src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />;
}

/** Bottom sheet; closes on back, on the scrim, or from inside. */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title?: string; children: React.ReactNode }) {
  useBackLayer(open, onClose);
  if (!open) return null;
  return (
    <div className="m-sheet-root">
      <div className="m-scrim" onClick={onClose} />
      <div className="m-sheet" role="dialog" aria-label={title}>
        <div className="m-sheet-handle" />
        {title && <div className="m-sheet-title">{title}</div>}
        <div className="m-sheet-body">{children}</div>
      </div>
    </div>
  );
}

export function useScrollToTop(ref: React.RefObject<HTMLDivElement | null>, resetKey: string | null) {
  useEffect(() => { ref.current?.scrollTo({ top: 0 }); }, [ref, resetKey]);
}

/** Virtualized list over a paged data source. Only visible rows are mounted. */
export function VirtualList<T>({ list, rowHeight, renderRow, empty, className, onRange }: {
  list: PagedList<T>;
  onRange?: (first: number, last: number) => void;
  rowHeight: number;
  renderRow: (item: T | undefined, index: number) => React.ReactNode;
  empty?: React.ReactNode;
  className?: string;
}) {
  const parent = useRef<HTMLDivElement>(null);
  const total = list.total ?? 0;
  const v = useVirtualizer({ count: total, getScrollElement: () => parent.current, estimateSize: () => rowHeight, overscan: 8 });
  const items = v.getVirtualItems();
  const first = items[0]?.index ?? 0;
  const last = items[items.length - 1]?.index ?? 0;
  useEffect(() => {
    if (total > 0) list.ensure(first, last);
    onRange?.(first, last);
  }, [first, last, total, list, onRange]);
  useScrollToTop(parent, list.resetKey);

  if (list.total === 0 && empty) return <div className="m-empty">{empty}</div>;
  return (
    <div ref={parent} className={`m-scroll ${className ?? ''}`}>
      <div style={{ height: v.getTotalSize(), position: 'relative' }}>
        {items.map((it) => (
          <div key={it.key} className="m-vrow" style={{ height: rowHeight, transform: `translateY(${it.start}px)` }}>
            {renderRow(list.get(it.index), it.index)}
          </div>
        ))}
      </div>
    </div>
  );
}

export function ChannelRow({ channel, programs, onClick, active, now }: {
  channel: MobileChannel | undefined;
  programs?: ProgramSlot[];
  onClick?: () => void;
  active?: boolean;
  now: number;
}) {
  if (!channel) return <div className="m-row m-row-skeleton"><div className="m-logo m-skel" /><div className="m-row-text"><div className="m-skel m-skel-line" /></div></div>;
  const cur = programs?.[0] && programs[0].start <= now ? programs[0] : undefined;
  const next = cur ? programs?.[1] : programs?.[0];
  return (
    <button type="button" className={`m-row${active ? ' m-row-active' : ''}`} onClick={onClick}>
      <Logo src={channel.stream_icon} name={channel.name} />
      <div className="m-row-text">
        <div className="m-row-title">{channel.channel_num ? <span className="m-num">{channel.channel_num}</span> : null}{channel.name}</div>
        {cur ? (
          <>
            <div className="m-row-sub">{cur.title}</div>
            <div className="m-progress"><div style={{ width: `${progressPct(cur, now)}%` }} /></div>
          </>
        ) : <div className="m-row-sub m-dim">No guide data</div>}
        {next && <div className="m-row-next">{formatClock(next.start)} {next.title}</div>}
      </div>
      {channel.is_favorite ? <span className="m-fav"><Icon name="star" size={18} /></span> : null}
    </button>
  );
}

export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

/** Visible ids from a paged list, for batched programme lookups. */
export function useVisibleIds(list: PagedList<MobileChannel>, from: number, to: number): string[] {
  const ids: string[] = [];
  for (let i = Math.max(0, from); i <= to; i++) {
    const c = list.get(i);
    if (c) ids.push(c.stream_id);
  }
  return ids;
}
