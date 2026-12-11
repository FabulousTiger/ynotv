import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { StoredChannel } from '../../db';
import type { useProbeRun } from '../../hooks/useProbeRun';
import type { ProviderStyles } from '../../hooks/useProviderStyles';
import { estimateRemainingSeconds, formatDuration } from '../../services/probeRank';
import { filterRows, groupRows, orderRows, statusOf, type SearchRow } from '../../services/searchModel';
import { panelGroups, panelOrders, toSearchFilters, useSearchPanelStore } from '../../stores/searchPanelStore';
import { CategoryChip } from '../CategoryChip';
import { ProviderTag } from '../ProviderTag';
import { FilterBar } from './FilterBar';
import { QualityChips, ResultRow } from './ResultRow';
import './SearchProbePanel.css';

interface SearchProbePanelProps {
  rows: SearchRow[];
  query: string;
  probe: ReturnType<typeof useProbeRun>;
  onPlayMain: (channel: StoredChannel) => void;
  onSendToSlot: (slot: number, channel: StoredChannel) => void;
  canSendToSlot: (slot: number) => boolean;
  providerStyles: ProviderStyles;
}

export function SearchProbePanel({
  rows, query, probe, onPlayMain, onSendToSlot, canSendToSlot, providerStyles,
}: SearchProbePanelProps) {
  const { t } = useTranslation('probe');
  const { group, order, filters, setGroup, setOrder, setFilters } = useSearchPanelStore();
  const currentRows = useMemo(() => rows.map((row) => ({
    ...row,
    probe: probe.probingIds[row.channel.stream_id] ? undefined : probe.effective[row.channel.stream_id] ?? row.probe,
  })), [rows, probe.effective, probe.probingIds]);
  const groups = useMemo(
    () => groupRows(filterRows(currentRows, toSearchFilters(filters)), group),
    [currentRows, filters, group]
  );
  const groupLabels = {
    none: t('panelGroupNone'), provider: t('panelProvider'), category: t('panelCategory'), event: t('panelGroupEvent'),
  };
  const orderLabels = { quality: t('panelOrderQuality'), name: t('panelOrderName'), source: t('panelOrderSource') };
  const { running, doneCount, total, elapsedSec } = probe;
  const eta = running ? estimateRemainingSeconds(elapsedSec, doneCount, total) : null;
  const canSend = canSendToSlot(2);
  const hasSearch = Boolean(query.trim() || rows.length || running);

  return (
    <div className="search-probe-panel">
      <header className="spp-header">
        <div className="spp-header-line">
          <div className="spp-summary">
            {query && <strong title={query}>{query}</strong>}
            {hasSearch && <span>{t('panelResults', { count: rows.length })}</span>}
          </div>
          <button type="button" className="spp-primary" disabled={!running && !rows.length} onClick={() => {
            if (running) probe.stop();
            else {
              setOrder('quality');
              void probe.start();
            }
          }}>
            {running ? t('rankStopProbing') : t('rankButton')}
          </button>
        </div>
        {total > 0 && (running || doneCount > 0) && (
          <div className="spp-progress">
            <div>{t('panelProbed', { done: doneCount, total })}{eta !== null && ` - ${t('rankEta', { time: formatDuration(eta) })}`}</div>
            <div className="spp-progress-track" role="progressbar" aria-label={t('rankButton')}
              aria-valuemin={0} aria-valuemax={total} aria-valuenow={doneCount}>
              <div style={{ width: `${(doneCount / total) * 100}%` }} />
            </div>
          </div>
        )}
      </header>

      {rows.length > 0 && (
        <>
          <FilterBar rows={currentRows} filters={filters} onChange={setFilters} providerStyles={providerStyles} />
          <div className="spp-controls spp-control-line">
            <div className="spp-control-line" role="group" aria-label={t('panelGroup')}>
              <span>{t('panelGroup')}</span>
              {panelGroups.map((mode) => (
                <button type="button" key={mode} className="spp-chip" aria-pressed={group === mode} onClick={() => setGroup(mode)}>
                  {groupLabels[mode]}
                </button>
              ))}
            </div>
            <div className="spp-control-line" role="group" aria-label={t('panelOrder')}>
              <span>{t('panelOrder')}</span>
              {panelOrders.map((mode) => (
                <button type="button" key={mode} className="spp-chip" aria-pressed={order === mode} onClick={() => setOrder(mode)}>
                  {orderLabels[mode]}
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      <div className="spp-results">
        {!groups.some((section) => section.rows.length) && (
          <p className="spp-empty">{!hasSearch ? t('panelHint') : rows.length ? t('rankEmpty') : t('panelNoResults')}</p>
        )}
        {groups.filter((section) => section.rows.length > 0).map((section) => {
          const ordered = orderRows(section.rows, order);
          const best = group === 'none' ? undefined : (order === 'quality' ? ordered : orderRows(section.rows, 'quality'))[0];
          return (
            <section key={section.id}>
              {group !== 'none' && (
                <h3 className="spp-group-heading">
                  {group === 'provider'
                    ? <ProviderTag sourceId={section.id} name={section.label || t('panelUnknownProvider')}
                      color={providerStyles.colorFor(section.id)} />
                    : group === 'category'
                      ? <CategoryChip label={section.label || t('panelUncategorized')} />
                      : <span>{section.label || t('panelNoEvent')}</span>}
                  <span>{t('panelResults', { count: section.rows.length })}</span>
                  {best?.probe && statusOf(best) === 'alive' && (
                    <span className="spp-group-quality">{t('panelBest')} <QualityChips probe={best.probe} /></span>
                  )}
                </h3>
              )}
              {ordered.map((row) => (
                <ResultRow key={row.key} row={row} color={providerStyles.colorFor(row.sourceId)}
                  probing={Boolean(probe.probingIds[row.channel.stream_id])} canSend={canSend}
                  onPlay={() => onPlayMain(row.channel)} onSend={() => onSendToSlot(2, row.channel)}
                  onReprobe={() => probe.reprobe(row.channel)} />
              ))}
            </section>
          );
        })}
      </div>
    </div>
  );
}
