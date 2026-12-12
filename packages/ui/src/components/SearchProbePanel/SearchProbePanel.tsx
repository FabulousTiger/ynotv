import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { StoredChannel } from '../../db';
import type { useProbeRun } from '../../hooks/useProbeRun';
import type { ProviderStyles } from '../../hooks/useProviderStyles';
import { estimateRemainingSeconds, formatDuration } from '../../services/probeRank';
import { filterRows, groupRows, manualKey, mergeManualOrder, moveManualRow, orderRows, pinFirst, statusOf, type SearchRow } from '../../services/searchModel';
import { panelGroups, panelOrders, toSearchFilters, useSearchPanelStore } from '../../stores/searchPanelStore';
import { CategoryChip } from '../CategoryChip';
import { ProviderTag } from '../ProviderTag';
import { FilterBar } from './FilterBar';
import { ManualRows } from './ManualRows';
import { ProviderPanes } from './ProviderPanes';
import { ProviderStatusStrip } from './ProviderStatusStrip';
import { QualityChips, ResultRow } from './ResultRow';
import './SearchProbePanel.css';

interface SearchProbePanelProps {
  rows: SearchRow[];
  query: string;
  scope: string;
  probe: ReturnType<typeof useProbeRun>;
  onPlayMain: (channel: StoredChannel) => void;
  onSendToSlot: (slot: number, channel: StoredChannel) => void;
  canSendToSlot: (slot: number) => boolean;
  providerStyles: ProviderStyles;
}

export function SearchProbePanel({
  rows, query, scope, probe, onPlayMain, onSendToSlot, canSendToSlot, providerStyles,
}: SearchProbePanelProps) {
  const { t } = useTranslation('probe');
  const { group, order, filters, compact, manualOrders, setGroup, setOrder, setFilters, setCompact, setManualOrder } = useSearchPanelStore();
  const root = useRef<HTMLDivElement>(null);
  const [small, setSmall] = useState(false);
  const isCompact = compact || small;
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const observer = new ResizeObserver(([{ contentRect }]) => {
      setSmall(contentRect.width < 600 || contentRect.height < 700);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const currentRows = useMemo(() => rows.map((row) => ({
    ...row,
    probe: probe.probingIds[row.channel.stream_id] ? undefined : probe.effective[row.channel.stream_id] ?? row.probe,
  })), [rows, probe.effective, probe.probingIds]);
  const groups = useMemo(
    () => groupRows(filterRows(currentRows, toSearchFilters(filters)), group).filter((section) => section.rows.length),
    [currentRows, filters, group]
  );
  const groupLabels = {
    none: t('panelGroupNone'), provider: t('panelProvider'), category: t('panelCategory'), event: t('panelGroupEvent'),
  };
  const orderLabels = {
    quality: t('panelOrderQuality'), manual: t('panelOrderManual'), name: t('panelOrderName'), source: t('panelOrderSource'),
  };
  const { running, doneCount, total, elapsedSec } = probe;
  const eta = running ? estimateRemainingSeconds(elapsedSec, doneCount, total) : null;
  const canSend = canSendToSlot(2);
  const hasSearch = Boolean(query.trim() || rows.length || running);

  const sections = groups.map((section) => {
    const key = manualKey(query, scope, group, section.id);
    const saved = manualOrders[key] ?? [];
    const ordered = orderRows(section.rows, order, saved);
    const best = group === 'none' ? undefined : (order === 'quality' ? ordered : orderRows(section.rows, 'quality'))[0];
    const name = section.label || t('panelUnknownProvider');
    const manual = order === 'manual';
    const keys = manual ? ordered.map((row) => row.key) : [];
    const move = (id: string, target: number) => {
      const next = moveManualRow(saved, keys, id, target);
      if (next !== saved) setManualOrder(key, next);
    };
    const resultRows = ordered.map((row, index) => (
      <ResultRow key={row.key} row={row} color={providerStyles.colorFor(row.sourceId)}
        probing={Boolean(probe.probingIds[row.channel.stream_id])} canSend={canSend} compact={isCompact}
        onPlay={() => onPlayMain(row.channel)} onSend={() => onSendToSlot(2, row.channel)}
        onReprobe={() => probe.reprobe(row.channel)}
        manual={manual ? {
          onMoveBy: (delta) => move(row.key, index + delta),
          onPin: () => setManualOrder(key, pinFirst(mergeManualOrder(saved, keys), new Set([row.key]))),
        } : undefined} />
    ));
    const heading = (
      <div className="spp-group-heading" role={group === 'none' ? undefined : 'heading'}
        aria-level={group === 'none' ? undefined : 3}>
        {group === 'provider' && <ProviderTag sourceId={section.id} name={name} color={providerStyles.colorFor(section.id)} />}
        {group === 'category' && <CategoryChip label={section.label || t('panelUncategorized')} />}
        {group === 'event' && <span>{section.label || t('panelNoEvent')}</span>}
        {group !== 'none' && <span className="spp-group-count">{t('panelResults', { count: section.rows.length })}</span>}
        {best?.probe && statusOf(best) === 'alive' && (
          <span className="spp-group-quality">{t('panelBest')} <QualityChips probe={best.probe} /></span>
        )}
        {manual && <button type="button" className="spp-chip" disabled={!saved.length}
          onClick={() => setManualOrder(key, [])}>{t('panelResetOrder')}</button>}
      </div>
    );
    return {
      id: section.id, name, heading,
      rows: manual ? <ManualRows key={key} rows={ordered} onMove={move}>{resultRows}</ManualRows> : resultRows,
    };
  });

  return (
    <div ref={root} className={`search-probe-panel${isCompact ? ' spp-compact' : ''}`}>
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
          <ProviderStatusStrip rows={rows} providerStyles={providerStyles} />
          <FilterBar rows={currentRows} filters={filters} onChange={setFilters} providerStyles={providerStyles} compact={isCompact}>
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
              <button type="button" className="spp-chip" aria-pressed={compact} onClick={() => setCompact(!compact)}>
                {t('panelCompact')}
              </button>
            </div>
          </FilterBar>
        </>
      )}

      {group === 'provider' && sections.length > 0 ? <ProviderPanes panes={sections} /> : (
        <div className="spp-results">
          {!sections.length && (
            <p className="spp-empty">{!hasSearch ? t('panelHint') : rows.length ? t('rankEmpty') : t('panelNoResults')}</p>
          )}
          {sections.map((section) => (
            <section key={section.id}>
              {(group !== 'none' || order === 'manual') && section.heading}
              {section.rows}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
