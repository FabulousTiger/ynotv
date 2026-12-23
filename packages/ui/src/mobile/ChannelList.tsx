import React, { useCallback, useState } from 'react';
import { ChannelRow, VirtualList, useNow, useVisibleIds } from './components';
import { usePrograms, type PagedList } from './data';
import { formatClock, progressPct, type ChannelFilter, type MobileChannel, type ProgramSlot } from './logic';
import { playChannel } from './playback';
import { useMobileStore } from './store';

/** Channel list with logo and now/next; tap plays. `guide` mode shows more programmes per row. */
export function ChannelList({ list, filter, empty, guide }: { list: PagedList<MobileChannel>; filter: ChannelFilter; empty?: React.ReactNode; guide?: boolean }) {
  const [range, setRange] = useState<[number, number]>([0, 20]);
  const onRange = useCallback((a: number, b: number) => setRange((r) => (r[0] === a && r[1] === b ? r : [a, b])), []);
  const now = useNow();
  const ids = useVisibleIds(list, range[0], range[1]);
  const programs = usePrograms(ids, guide ? 8 : 4, guide ? 5 : 2);
  const playingId = useMobileStore((s) => s.playing?.channel?.stream_id);

  return (
    <VirtualList
      list={list}
      rowHeight={guide ? 120 : 76}
      onRange={onRange}
      empty={empty}
      renderRow={(c, i) => guide
        ? <GuideRow channel={c} slots={c ? programs.get(c.stream_id) ?? [] : []} now={now} onPlay={() => c && playChannel(c, filter, i)} />
        : <ChannelRow channel={c} programs={c ? programs.get(c.stream_id) : undefined} now={now} active={!!c && c.stream_id === playingId} onClick={() => c && playChannel(c, filter, i)} />}
    />
  );
}

function GuideRow({ channel, slots, now, onPlay }: { channel: MobileChannel | undefined; slots: ProgramSlot[]; now: number; onPlay: () => void }) {
  if (!channel) return <div className="m-guide-row m-row-skeleton" />;
  return (
    <div className="m-guide-row">
      <button type="button" className="m-guide-channel" onClick={onPlay}>
        <span className="m-guide-name">{channel.name}</span>
      </button>
      <div className="m-guide-slots">
        {slots.length === 0 && <div className="m-guide-slot m-dim">No guide data</div>}
        {slots.map((p, idx) => {
          const live = p.start <= now;
          return (
            <button type="button" key={`${p.start}-${idx}`} className={`m-guide-slot${live ? ' m-guide-live' : ''}`} onClick={live ? onPlay : undefined}>
              <span className="m-guide-time">{live ? 'Now' : formatClock(p.start)}</span>
              <span className="m-guide-title">{p.title}</span>
              {live && <span className="m-progress"><span style={{ width: `${progressPct(p, now)}%` }} /></span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
