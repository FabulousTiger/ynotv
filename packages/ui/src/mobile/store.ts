import { create } from 'zustand';
import type { ChannelFilter, MobileChannel } from './logic';

export type MobileTab = 'live' | 'guide' | 'vod' | 'search' | 'more';

export interface NowPlaying {
  kind: 'live' | 'vod';
  title: string;
  subtitle?: string;
  channel?: MobileChannel;
  /** List the channel was picked from, for channel up/down. */
  filter?: ChannelFilter;
  index?: number;
}

interface MobileState {
  tab: MobileTab;
  setTab: (tab: MobileTab) => void;
  liveFilter: ChannelFilter;
  liveFilterLabel: string;
  setLiveFilter: (f: ChannelFilter, label: string) => void;
  playing: NowPlaying | null;
  setPlaying: (p: NowPlaying | null) => void;
  syncMessage: string | null;
  setSyncMessage: (m: string | null) => void;
  dataVersion: number;
  bumpData: () => void;
  vodSearch: string;
  setVodSearch: (q: string) => void;
}

export const useMobileStore = create<MobileState>((set) => ({
  tab: 'live',
  setTab: (tab) => set({ tab }),
  liveFilter: { kind: 'all' },
  liveFilterLabel: 'All channels',
  setLiveFilter: (liveFilter, liveFilterLabel) => set({ liveFilter, liveFilterLabel }),
  playing: null,
  setPlaying: (playing) => set({ playing }),
  syncMessage: null,
  setSyncMessage: (syncMessage) => set({ syncMessage }),
  dataVersion: 0,
  bumpData: () => set((s) => ({ dataVersion: s.dataVersion + 1 })),
  vodSearch: '',
  setVodSearch: (vodSearch) => set({ vodSearch }),
}));
