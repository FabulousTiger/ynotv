import { useId } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useTranslation } from 'react-i18next';
import { formatTime } from '../../utils/dateTime';
import { useEpgClockFormat } from '../../stores/uiStore';
import { PROVIDER_IN_USE } from '../../services/connectionManager';
import { deadReason, effectiveVideoBitrate, resolutionClass, resolutionLabel } from '../../services/probeRank';
import { rowChannelTag, rowProgramme, rowQualityHint, rowTitle, statusOf, type SearchRow } from '../../services/searchModel';
import type { ProbeChannelResult } from '../../services/stream-probe';
import { StreamLanguageTag } from '../sports/StreamLanguage';

interface ResultRowProps {
  row: SearchRow;
  probing: boolean;
  canSend: boolean;
  onPlay: () => void;
  onSend: () => void;
  onReprobe: () => void;
  showLiveBadge: boolean;
  manual?: { onMoveBy: (delta: number) => void; onPin: () => void };
  /** Other copies of the same station folded under this row, and whether they are shown. */
  variants?: { count: number; expanded: boolean; onToggle: () => void };
  /** An expanded copy shown under its station's row. */
  variant?: boolean;
}

export function QualityChips({ probe }: { probe: ProbeChannelResult }) {
  const { t } = useTranslation('probe');
  const bitrate = effectiveVideoBitrate(probe);
  const { height, fps } = probe;
  return (
    <>
      {height ? <span className="spp-badge">{resolutionLabel(height)}</span> : null}
      {fps ? <span className="spp-badge">{t('panelFps', { fps: Math.round(fps) })}</span> : null}
      {bitrate !== undefined && (
        <span className="spp-badge">
          {bitrate >= 1000
            ? t('panelMbps', { bitrate: (bitrate / 1000).toFixed(1) })
            : t('panelKbps', { bitrate: Math.round(bitrate) })}
        </span>
      )}
    </>
  );
}

export function ResultRow({ row, probing, canSend, onPlay, onSend, onReprobe, showLiveBadge, manual, variants, variant }: ResultRowProps) {
  const { t } = useTranslation('probe');
  const clockFormat = useEpgClockFormat();
  const descriptionId = useId();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: row.key, disabled: !manual });
  const status = probing ? 'waiting' : statusOf(row);
  const reason = row.probe && status === 'dead' ? deadReason(row.probe) : undefined;
  const reasonLabels = {
    'no-signal': t('rankNoSignal'),
    'no-video-info': t('panelNoVideoInfo'),
    blocked: t('panelBlocked'),
    transient: row.probe?.error_reason === PROVIDER_IN_USE ? t('panelProviderInUse') : t('panelDead'),
    dead: t('panelDead'),
  };
  const title = rowTitle(row);
  const programme = rowProgramme(row, title);
  const now = row.nowProgramTitle ?? (row.match === 'live' ? row.matchedProgramTitle : undefined);
  const next = row.nextProgramTitle ?? (row.match === 'upcoming' ? row.matchedProgramTitle : undefined);
  const height = status === 'alive' ? row.probe?.height : rowQualityHint(row.channel.name || row.name);
  const badge = reason ? t('panelDead') : height ? resolutionLabel(height) : status === 'waiting' ? t('panelWaiting') : '—';
  const quality = status === 'alive' && height ? resolutionClass(height) : status;
  const bitrate = status === 'alive' && row.probe ? effectiveVideoBitrate(row.probe) : undefined;
  const fps = status === 'alive' ? row.probe?.fps : undefined;
  const estimates = [
    fps ? t('panelFps', { fps: Math.round(fps) }) : '',
    bitrate === undefined ? '' : bitrate >= 1000
      ? t('panelMbps', { bitrate: (bitrate / 1000).toFixed(1) })
      : t('panelKbps', { bitrate: Math.round(bitrate) }),
  ].filter(Boolean);
  const provider = row.providerName || t('panelUnknownProvider');
  const description = [provider, status === 'alive' && height ? resolutionLabel(height) : '', ...estimates]
    .filter(Boolean).join(', ');
  const titleTooltip = [
    row.channel.name || row.name,
    row.categoryLabel,
    description,
    row.matchReason !== 'Channel name' && row.matchReason,
    now && t('panelNowProgram', { title: now }),
    next && next !== now && t('panelNextProgram', { title: next }),
    programme !== now && programme !== next && programme,
  ].filter(Boolean);
  return (
    <div className={`spp-row spp-row-${status}${variant ? ' spp-row-variant' : ''}`} ref={manual ? setNodeRef : undefined}
      style={manual ? { transform: CSS.Translate.toString(transform), transition, zIndex: isDragging ? 2 : undefined } : undefined}
      onKeyDown={manual ? (event) => {
        if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
        event.preventDefault();
        event.stopPropagation();
        manual.onMoveBy(event.key === 'ArrowUp' ? -1 : 1);
      } : undefined}>
      {manual && (
        <button type="button" className="spp-chip spp-drag-handle" ref={setActivatorNodeRef} {...attributes} {...listeners}
          title={t('panelReorderInstructions')} aria-label={t('panelReorderRow', { name: row.name })}
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown">
          <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
            <path d="M3 1h2v2H3zm4 0h2v2H7zM3 5h2v2H3zm4 0h2v2H7zM3 9h2v2H3zm4 0h2v2H7z" />
          </svg>
        </button>
      )}
      <button type="button" className="spp-row-main" onClick={onPlay}
        aria-label={title} aria-describedby={descriptionId} title={titleTooltip.join('\n')}>
        <span className="spp-row-line">
          <span className={`spp-badge spp-quality spp-quality-${quality}`} title={reason ? reasonLabels[reason] : undefined}>
            {probing && <span className="spp-spinner" aria-label={t('rankProbingRow')} />}
            {badge}
          </span>
          <span className="spp-row-name">{title}</span>
          {showLiveBadge && row.match === 'live' && <span className="spp-badge spp-live">{t('panelLiveBadge')}</span>}
          {row.match === 'upcoming' && row.matchStartMs !== undefined && (
            <span className="spp-badge">{formatTime(new Date(row.matchStartMs), {
              hour: '2-digit', minute: '2-digit', hour12: clockFormat !== '24h',
            })}</span>
          )}
        </span>
        <span className="spp-row-line spp-row-meta">
          <StreamLanguageTag {...rowChannelTag(row)} />
          <span className="spp-row-provider">{provider}</span>
          {estimates.map((metric) => <span key={metric}>{metric}</span>)}
          {programme && <span className="spp-row-programme">{programme}</span>}
        </span>
      </button>
      <span id={descriptionId} hidden>{description}</span>
      {variants && variants.count > 0 && (
        <button type="button" className="spp-chip spp-variants" aria-expanded={variants.expanded} onClick={variants.onToggle}
          title={t('panelCopies', { count: variants.count })}>
          {t('panelCopiesShort', { count: variants.count })}
        </button>
      )}
      <div className="spp-row-actions">
        {canSend && <button type="button" className="spp-play" onClick={onSend}
          title={t('panelPlaySlot')} aria-label={t('panelPlaySlot')}>2</button>}
        <button type="button" className="spp-chip spp-reprobe" onClick={onReprobe} disabled={probing}
          aria-label={t('rankReprobe')} title={t('rankReprobe')}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M14 2v4h-4m4 0A6 6 0 1 0 14 10" />
          </svg>
        </button>
        {manual && (
          <button type="button" className="spp-chip spp-pin" onClick={manual.onPin}
            aria-label={t('panelPinRow', { name: row.name })} title={t('panelPinRow', { name: row.name })}>
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <path d="M5 2h6l-1 4 2 3H4l2-3zm3 7v5" />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
}
