// Android phone shell: bottom navigation over the shared data, sync and
// player code. Loaded from main.tsx instead of the desktop App on Android.
import React, { useEffect } from 'react';
import { useAutoSync } from '../hooks/useAutoSync';
import { useUIStore } from '../stores/uiStore';
import { useToastStore } from '../stores/toastStore';
import { useBackLayer } from './back';
import { Icon } from './components';
import { GuideScreen, LiveScreen, SearchScreen } from './LiveScreens';
import { MoreScreen } from './MoreScreen';
import { PlayerView } from './PlayerView';
import { VodScreen } from './VodScreen';
import { useMobileStore, type MobileTab } from './store';
import './mobile.css';

const TABS: Array<{ id: MobileTab; label: string; icon: string }> = [
  { id: 'live', label: 'Live', icon: 'live' },
  { id: 'guide', label: 'Guide', icon: 'guide' },
  { id: 'vod', label: 'Movies', icon: 'vod' },
  { id: 'search', label: 'Search', icon: 'search' },
  { id: 'more', label: 'More', icon: 'more' },
];

function Toasts() {
  const toasts = useToastStore((s: any) => s.toasts ?? []);
  if (!toasts.length) return null;
  return (
    <div className="m-toasts" aria-live="polite">
      {toasts.slice(-2).map((t: any) => <div key={t.id} className={`m-toast m-toast-${t.type ?? 'info'}`}>{t.message}</div>)}
    </div>
  );
}

function SyncBanner() {
  const own = useMobileStore((s) => s.syncMessage);
  const auto = useUIStore((s) => s.syncStatusMessage);
  const msg = own ?? auto;
  if (!msg) return null;
  return <div className="m-sync-banner"><span className="m-spinner m-spinner-sm" /> <span>{msg}</span></div>;
}

export default function MobileApp() {
  const tab = useMobileStore((s) => s.tab);
  const setTab = useMobileStore((s) => s.setTab);
  const playing = useMobileStore((s) => s.playing);

  // Same startup work as the desktop App: settings come from main.tsx; this
  // runs the startup + periodic stale-source sync.
  useAutoSync();

  useEffect(() => {
    document.documentElement.classList.add('m-android');
    return () => document.documentElement.classList.remove('m-android');
  }, []);

  // Back on a secondary tab returns to Live before leaving the app.
  useBackLayer(tab !== 'live', () => setTab('live'));

  return (
    <div className={`m-app${playing ? ' m-app-playing' : ''}`}>
      <SyncBanner />
      <main className="m-main">
        {tab === 'live' && <LiveScreen />}
        {tab === 'guide' && <GuideScreen />}
        {tab === 'vod' && <VodScreen />}
        {tab === 'search' && <SearchScreen />}
        {tab === 'more' && <MoreScreen />}
      </main>
      <nav className="m-nav" aria-label="Main">
        {TABS.map((t) => (
          <button type="button" key={t.id} className={`m-nav-item${tab === t.id ? ' m-active' : ''}`} onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined}>
            <span className="m-nav-pill"><Icon name={t.icon} /></span>
            <span className="m-nav-label">{t.label}</span>
          </button>
        ))}
      </nav>
      <PlayerView />
      <Toasts />
    </div>
  );
}
