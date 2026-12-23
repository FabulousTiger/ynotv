import React, { useEffect, useState } from 'react';
import type { Source, SourceType } from '@ynotv/core';
import { clearSourceData, clearVodData } from '../db';
import { markSourceDeleted, syncSource, syncVodForSource, syncAllStaleGlobalEpgLinks } from '../db/sync';
import { useToastStore } from '../stores/toastStore';
import { AboutTab } from '../components/settings/AboutTab';
import { useBackLayer } from './back';
import { Icon, IconButton, TopBar } from './components';
import { useSources } from './data';
import { useMobileStore } from './store';

let syncing = false;

/** Sync one or more sources (channels + guide, then VOD), reporting progress in the shell banner. */
export async function syncSources(sources: Source[]) {
  if (syncing) return;
  syncing = true;
  const { setSyncMessage, bumpData } = useMobileStore.getState();
  const toast = useToastStore.getState().addToast;
  const done: string[] = [];
  try {
    for (const [i, s] of sources.entries()) {
      const prefix = sources.length > 1 ? `[${i + 1}/${sources.length}] ${s.name}` : s.name;
      if (!s.vod_only) {
        setSyncMessage(`${prefix}: starting`);
        const r = await syncSource(s, (m) => setSyncMessage(`${prefix}: ${m}`));
        if (r.success) done.push(s.id);
        else toast(`${s.name}: ${r.error ?? 'sync failed'}`, 'error');
        bumpData();
      }
      if ((s.type === 'xtream' || s.type === 'stalker') && !s.live_tv_only) {
        setSyncMessage(`${prefix}: movies and series`);
        const v = await syncVodForSource(s);
        if (!v.success) toast(`${s.name}: ${v.error ?? 'VOD sync failed'}`, 'error');
        bumpData();
      }
    }
    if (done.length) await syncAllStaleGlobalEpgLinks((m) => setSyncMessage(m), done).catch(() => {});
    if (done.length) toast(`Synced ${done.length} playlist${done.length > 1 ? 's' : ''}`, 'success');
  } finally {
    syncing = false;
    setSyncMessage(null);
    bumpData();
  }
}

interface FormState { name: string; type: SourceType; url: string; username: string; password: string; mac: string; epgUrl: string; liveOnly: boolean }
const EMPTY: FormState = { name: '', type: 'xtream', url: '', username: '', password: '', mac: '', epgUrl: '', liveOnly: false };

export function validateSourceForm(f: FormState): string | null {
  if (!f.name.trim()) return 'Enter a name.';
  if (!/^https?:\/\//i.test(f.url.trim())) return 'The address must start with http:// or https://';
  if (f.type === 'xtream' && (!f.username.trim() || !f.password.trim())) return 'Enter the user name and password.';
  if (f.type === 'stalker' && !/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(f.mac.trim())) return 'Enter the MAC address as 00:1A:79:XX:XX:XX.';
  return null;
}

function SourceForm({ initial, onClose }: { initial?: Source; onClose: () => void }) {
  useBackLayer(true, onClose);
  const [f, setF] = useState<FormState>(initial ? {
    name: initial.name, type: initial.type, url: initial.url, username: initial.username ?? '', password: initial.password ?? '',
    mac: initial.mac ?? '', epgUrl: initial.epg_url ?? '', liveOnly: !!initial.live_tv_only,
  } : EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  const save = async () => {
    const err = validateSourceForm(f);
    if (err) { setError(err); return; }
    setBusy(true);
    const source: Source = {
      ...(initial ?? {}),
      id: initial?.id ?? crypto.randomUUID(),
      name: f.name.trim(),
      type: f.type,
      url: f.url.trim(),
      enabled: initial?.enabled ?? true,
      username: f.type === 'xtream' ? f.username.trim() : undefined,
      password: f.type === 'xtream' ? f.password.trim() : undefined,
      mac: f.type === 'stalker' ? f.mac.trim() : undefined,
      epg_url: f.epgUrl.trim() || undefined,
      auto_load_epg: initial?.auto_load_epg ?? true,
      live_tv_only: f.liveOnly || undefined,
    } as Source;
    const res = await window.storage.saveSource(source);
    setBusy(false);
    if (res?.error) { setError(res.error); return; }
    useMobileStore.getState().bumpData();
    onClose();
    syncSources([source]);
  };

  return (
    <div className="m-detail">
      <TopBar title={initial ? 'Edit playlist' : 'Add playlist'} onBack={onClose} />
      <div className="m-scroll m-form">
        <div className="m-seg">
          {(['xtream', 'm3u', 'stalker'] as const).map((t) => (
            <button type="button" key={t} className={f.type === t ? 'm-active' : ''} onClick={() => setF({ ...f, type: t })}>{t === 'xtream' ? 'Xtream' : t === 'm3u' ? 'M3U' : 'Stalker'}</button>
          ))}
        </div>
        <label className="m-field"><span>Name</span><input className="m-input" value={f.name} onChange={set('name')} placeholder="My provider" /></label>
        <label className="m-field"><span>{f.type === 'm3u' ? 'Playlist URL' : 'Server address'}</span>
          <input className="m-input" value={f.url} onChange={set('url')} inputMode="url" autoCapitalize="off" autoCorrect="off" placeholder={f.type === 'm3u' ? 'http://…/playlist.m3u' : 'http://provider.com:8080'} /></label>
        {f.type === 'xtream' && <>
          <label className="m-field"><span>User name</span><input className="m-input" value={f.username} onChange={set('username')} autoCapitalize="off" autoCorrect="off" /></label>
          <label className="m-field"><span>Password</span><input className="m-input" type="password" value={f.password} onChange={set('password')} /></label>
        </>}
        {f.type === 'stalker' && <label className="m-field"><span>MAC address</span><input className="m-input" value={f.mac} onChange={set('mac')} autoCapitalize="characters" placeholder="00:1A:79:00:00:00" /></label>}
        <label className="m-field"><span>Guide (XMLTV) URL, optional</span><input className="m-input" value={f.epgUrl} onChange={set('epgUrl')} inputMode="url" autoCapitalize="off" /></label>
        {f.type !== 'm3u' && <label className="m-check"><input type="checkbox" checked={f.liveOnly} onChange={set('liveOnly')} /> <span>Live TV only (skip movies and series)</span></label>}
        {error && <div className="m-error">{error}</div>}
        <button type="button" className="m-btn m-btn-primary m-btn-block" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save and sync'}</button>
      </div>
    </div>
  );
}

function SourcesPage({ onClose }: { onClose: () => void }) {
  useBackLayer(true, onClose);
  const sources = useSources();
  const [editing, setEditing] = useState<Source | 'new' | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const syncMessage = useMobileStore((s) => s.syncMessage);

  useEffect(() => { if (sources && sources.length === 0) setEditing('new'); }, [sources?.length]);

  const remove = async (s: Source) => {
    markSourceDeleted(s.id);
    await clearSourceData(s.id).catch(() => {});
    await clearVodData(s.id).catch(() => {});
    await window.storage.deleteSource(s.id);
    setConfirm(null);
    useMobileStore.getState().bumpData();
  };

  const toggle = async (s: Source) => {
    await window.storage.saveSource({ ...s, enabled: s.enabled === false });
    useMobileStore.getState().bumpData();
  };

  if (editing) return <SourceForm initial={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />;
  const list = (sources ?? []).filter((s) => s.type !== 'epg');
  return (
    <div className="m-detail">
      <TopBar title="Playlists" onBack={onClose} actions={<>
        <IconButton icon="sync" label="Sync all" onClick={() => syncSources(list.filter((s) => s.enabled !== false))} />
        <IconButton icon="add" label="Add playlist" onClick={() => setEditing('new')} />
      </>} />
      <div className="m-scroll">
        {syncMessage && <div className="m-note">{syncMessage}</div>}
        {list.map((s) => (
          <div key={s.id} className="m-source">
            <button type="button" className="m-source-main" onClick={() => setEditing(s)}>
              <div className="m-row-title">{s.name}</div>
              <div className="m-dim m-small">{s.type.toUpperCase()}{s.enabled === false ? ' · off' : ''}</div>
            </button>
            <label className="m-switch" aria-label="Enabled"><input type="checkbox" checked={s.enabled !== false} onChange={() => toggle(s)} /><span /></label>
            <IconButton icon="sync" label={`Sync ${s.name}`} onClick={() => syncSources([s])} />
            {confirm === s.id
              ? <button type="button" className="m-btn m-btn-danger" onClick={() => remove(s)}>Delete</button>
              : <IconButton icon="trash" label={`Delete ${s.name}`} onClick={() => setConfirm(s.id)} />}
          </div>
        ))}
        <p className="m-dim m-pad">M3U files on the phone and EPG-only sources: use a URL for now. Sources added on the desktop app are not shared; add them here.</p>
      </div>
    </div>
  );
}

function SettingsPage({ onClose }: { onClose: () => void }) {
  useBackLayer(true, onClose);
  const [s, setS] = useState<Record<string, any> | null>(null);
  useEffect(() => { window.storage.getSettings().then((r: any) => setS(r?.data ?? {})); }, []);
  const update = (patch: Record<string, unknown>) => { setS({ ...(s ?? {}), ...patch }); window.storage.updateSettings(patch); };
  if (!s) return null;
  const hours = (k: string, label: string, def: number, opts: number[]) => (
    <label className="m-field"><span>{label}</span>
      <select className="m-input" value={s[k] ?? def} onChange={(e) => update({ [k]: Number(e.target.value) })}>
        {opts.map((h) => <option key={h} value={h}>{h === 0 ? 'Never' : `Every ${h} h`}</option>)}
      </select></label>
  );
  return (
    <div className="m-detail">
      <TopBar title="Settings" onBack={onClose} />
      <div className="m-scroll m-form">
        <div className="m-section-title">Refresh</div>
        {hours('epgRefreshHours', 'Channels and guide', 6, [0, 3, 6, 12, 24, 48])}
        {hours('vodRefreshHours', 'Movies and series', 24, [0, 12, 24, 48, 168])}
        <div className="m-section-title">About</div>
        <div className="m-embedded"><AboutTab /></div>
      </div>
    </div>
  );
}

export function MoreScreen() {
  const [page, setPage] = useState<'sources' | 'settings' | null>(null);
  const sources = useSources();
  const syncMessage = useMobileStore((s) => s.syncMessage);
  if (page === 'sources') return <SourcesPage onClose={() => setPage(null)} />;
  if (page === 'settings') return <SettingsPage onClose={() => setPage(null)} />;
  return (
    <>
      <TopBar title="More" />
      <div className="m-scroll">
        <button type="button" className="m-list-item" onClick={() => setPage('sources')}>
          <Icon name="live" /><span className="m-list-text">Playlists<span className="m-dim m-small"> · {sources?.filter((s) => s.type !== 'epg').length ?? 0}</span></span><Icon name="chevron" />
        </button>
        <button type="button" className="m-list-item" disabled={!!syncMessage} onClick={() => syncSources((sources ?? []).filter((s) => s.enabled !== false && s.type !== 'epg'))}>
          <Icon name="sync" /><span className="m-list-text">{syncMessage ? 'Syncing…' : 'Sync all now'}</span>
        </button>
        <button type="button" className="m-list-item" onClick={() => setPage('settings')}>
          <Icon name="more" /><span className="m-list-text">Settings</span><Icon name="chevron" />
        </button>
      </div>
    </>
  );
}
