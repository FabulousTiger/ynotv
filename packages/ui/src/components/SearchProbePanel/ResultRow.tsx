import { useId } from 'react';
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

export function ResultRow({ row, color, probing, canSend, onPlay, onSend, onReprobe }: ResultRowProps) {
  const { t } = useTranslation('probe');
  const clockFormat = useEpgClockFormat();
  const detailId = useId();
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
  const hasDetail = Boolean(nowTitle || nextTitle);

  return (
    <div className={`spp-row spp-row-${status}`}>
      <button type="button" className="spp-row-main" onClick={onPlay}
        aria-label={row.name} aria-describedby={hasDetail ? detailId : undefined}>
        <span className="spp-row-line">
          <span className="spp-row-name">{row.name}</span>
          {row.match === 'live' && <span className="spp-badge spp-live">{t('panelLiveBadge')}</span>}
          {row.match === 'upcoming' && row.matchStartMs !== undefined && (
            <span className="spp-badge">{formatTime(new Date(row.matchStartMs), {
              hour: '2-digit', minute: '2-digit', hour12: clockFormat !== '24h',
            })}</span>
          )}
        </span>
        <span className="spp-row-line">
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
        </span>
        {hasDetail && (
          <span className="spp-row-detail" id={detailId}>
            {nowTitle && <span>{t('panelNowProgram', { title: nowTitle })}</span>}
            {nextTitle && <span>{t('panelNextProgram', { title: nextTitle })}</span>}
          </span>
        )}
      </button>
      <div className="spp-row-actions">
        <button type="button" className="spp-play" onClick={onPlay} title={t('panelPlayMain')} aria-label={t('panelPlayMain')}>1</button>
        <span title={canSend ? undefined : t('panelSlotUnavailable')}>
          <button type="button" className="spp-play" onClick={onSend} disabled={!canSend}
            title={canSend ? t('panelPlaySlot') : t('panelSlotUnavailable')} aria-label={t('panelPlaySlot')}>2</button>
        </span>
        <button type="button" className="spp-chip spp-reprobe" onClick={onReprobe} disabled={probing}>
          {t('rankReprobe')}
        </button>
      </div>
    </div>
  );
}
