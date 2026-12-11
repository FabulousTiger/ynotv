import { useId } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useTranslation } from 'react-i18next';
import { formatTime } from '../../utils/dateTime';
import { useEpgClockFormat } from '../../stores/uiStore';
import { PROVIDER_IN_USE } from '../../services/connectionManager';
import { deadReason, effectiveVideoBitrate, resolutionLabel } from '../../services/probeRank';
import { statusOf, type SearchRow } from '../../services/searchModel';
import type { ProbeChannelResult } from '../../services/stream-probe';
import { CategoryChip } from '../CategoryChip';
import { ProviderTag } from '../ProviderTag';

interface ResultRowProps {
  row: SearchRow;
  color: string;
  probing: boolean;
  canSend: boolean;
  onPlay: () => void;
  onSend: () => void;
  onReprobe: () => void;
  compact?: boolean;
  manual?: { onMoveBy: (delta: number) => void; onPin: () => void };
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

export function ResultRow({ row, color, probing, canSend, onPlay, onSend, onReprobe, compact, manual }: ResultRowProps) {
  const { t } = useTranslation('probe');
  const clockFormat = useEpgClockFormat();
  const detailId = useId();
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
  const nowTitle = row.nowProgramTitle ?? (row.match === 'live' ? row.matchedProgramTitle : undefined);
  const nextTitle = row.nextProgramTitle ?? (row.match === 'upcoming' ? row.matchedProgramTitle : undefined);
  const formatProgram = (title: string | undefined, start: number | undefined) => {
    if (!title) return undefined;
    if (start === undefined) return title;
    return t('panelProgramAt', { title, time: formatTime(new Date(start), {
      hour: '2-digit', minute: '2-digit', hour12: clockFormat !== '24h',
    }) });
  };
  const now = formatProgram(nowTitle, row.nowProgramStartMs ?? (row.match === 'live' ? row.matchStartMs : undefined));
  const next = formatProgram(nextTitle, row.nextProgramStartMs ?? (row.match === 'upcoming' ? row.matchStartMs : undefined));
  const detail = [
    now && t('panelNowProgram', { title: now }),
    next && t('panelNextProgram', { title: next }),
  ].filter(Boolean);
  const hasMatchChip = row.match === 'live' || (row.match === 'upcoming' && row.matchStartMs !== undefined);
  const chipCount = 1 + Number(Boolean(row.categoryLabel)) + Number(hasMatchChip) +
    (row.probe && status === 'alive'
      ? Number(Boolean(row.probe.height)) + Number(Boolean(row.probe.fps)) + Number(effectiveVideoBitrate(row.probe) !== undefined)
      : 1);

  return (
    <div className={`spp-row spp-row-${status}`} ref={manual ? setNodeRef : undefined}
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
        aria-label={row.name} aria-describedby={detail.length ? detailId : undefined} title={detail.join('\n') || undefined}>
        <span className="spp-row-line">
          <span className="spp-row-name">{row.name}</span>
          {compact && <span className="spp-badge" aria-label={t('panelChipCount', { count: chipCount })}>{chipCount}</span>}
          {!compact && row.match === 'live' && <span className="spp-badge spp-live">{t('panelLiveBadge')}</span>}
          {!compact && row.match === 'upcoming' && row.matchStartMs !== undefined && (
            <span className="spp-badge">{formatTime(new Date(row.matchStartMs), {
              hour: '2-digit', minute: '2-digit', hour12: clockFormat !== '24h',
            })}</span>
          )}
        </span>
        {!compact && <span className="spp-row-line">
          <ProviderTag sourceId={row.sourceId} name={row.providerName || t('panelUnknownProvider')} color={color} compact />
          <CategoryChip label={row.categoryLabel} />
          {probing ? (
            <span className="spp-badge"><span className="spp-spinner" aria-hidden="true" />{t('rankProbingRow')}</span>
          ) : reason ? (
            <span className="spp-badge spp-dead-reason">{reasonLabels[reason]}</span>
          ) : row.probe && status === 'alive' ? (
            <QualityChips probe={row.probe} />
          ) : (
            <span className="spp-badge">{t('panelWaiting')}</span>
          )}
        </span>}
        {detail.length > 0 && (
          <span className="spp-row-detail" id={detailId}>
            {detail.map((line) => <span key={line}>{line}</span>)}
          </span>
        )}
      </button>
      <div className="spp-row-actions">
        <button type="button" className="spp-play" onClick={onPlay} title={t('panelPlayMain')} aria-label={t('panelPlayMain')}>1</button>
        <span title={canSend ? undefined : t('panelSlotUnavailable')}>
          <button type="button" className="spp-play" onClick={onSend} disabled={!canSend}
            title={canSend ? t('panelPlaySlot') : t('panelSlotUnavailable')} aria-label={t('panelPlaySlot')}>2</button>
        </span>
        <button type="button" className="spp-chip spp-reprobe" onClick={onReprobe} disabled={probing}
          aria-label={t('rankReprobe')} title={t('rankReprobe')}>
          {compact ? (
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <path d="M14 2v4h-4m4 0A6 6 0 1 0 14 10" />
            </svg>
          ) : t('rankReprobe')}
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
