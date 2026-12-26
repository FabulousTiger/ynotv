import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { StoredChannel } from '../../db';
import type { useProbeRun } from '../../hooks/useProbeRun';
import type { ProviderStyles } from '../../hooks/useProviderStyles';
import { estimateRemainingSeconds, formatDuration } from '../../services/probeRank';
import { bestPlayableRow, collapseStations, filterRows, groupRows, manualKey, mergeManualOrder, moveManualRow, orderAfterRank, orderRows, probeOrder, pinFirst, statusOf, type SearchRow } from '../../services/searchModel';
import { emptyPanelFilters, panelGroups, panelOrders, toSearchFilters, useSearchPanelStore } from '../../stores/searchPanelStore';
import { keepRowForLanguages } from '../../services/sports/matchPanel';
import { useSportsStreamFilterStore } from '../../stores/sportsStreamFilterStore';
import { StreamLanguageFilter } from '../sports/StreamLanguage';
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
  /** A match card's Search is still looking for the match's channels. */
  matchLoading?: boolean;
}

const MATCH_BUCKETS = ['showing', 'might', 'other'] as const;
type MatchBucket = typeof MATCH_BUCKETS[number];

// Copies of a match's channel are backups the user wants at hand, so the best few stay open under it.
const MATCH_COPIES_SHOWN = 3;

export function SearchProbePanel({
  rows, query, scope, probe, onPlayMain, onSendToSlot, canSendToSlot, providerStyles, matchLoading = false,
}: SearchProbePanelProps) {
  const { t } = useTranslation('probe');
  const { t: tSports } = useTranslation('sports');
  const { group, order, filters, compact, manualOrders, setGroup, setOrder, setFilters, setCompact, setManualOrder } = useSearchPanelStore();
  const languageGroups = useSportsStreamFilterStore((state) => state.languageGroups);
  const matchMode = matchLoading || rows.some((row) => row.matchGroup);
  const root = useRef<HTMLDivElement>(null);
  const [small, setSmall] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const toggleExpanded = (stationId: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (!next.delete(stationId)) next.add(stationId);
    return next;
  });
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
  const filteredRows = useMemo(() => {
    const kept = filterRows(currentRows, toSearchFilters(filters));
    if (!matchMode || languageGroups.length === 0) return kept;
    return kept.filter((row) => keepRowForLanguages(row, languageGroups));
  }, [currentRows, filters, matchMode, languageGroups]);
  // A match search splits the rows into its groups first; the chosen grouping applies inside each.
  const buckets = useMemo(() => (matchMode ? MATCH_BUCKETS : (['other'] as const)).map((bucket) => {
    const bucketRows = filteredRows.filter((row) => (row.matchGroup ?? 'other') === bucket || !matchMode)
      .sort((a, b) => (a.matchRank ?? 99) - (b.matchRank ?? 99));
    return { bucket, groups: groupRows(bucketRows, group).filter((section) => section.rows.length) };
  }).filter((b) => b.groups.length), [filteredRows, matchMode, group]);
  const bucketLabels: Record<MatchBucket, string> = {
    showing: t('panelShowingMatch'), might: t('panelMightShow'), other: t('panelOtherResults'),
  };
  const groupLabels = {
    none: t('panelGroupNone'), provider: t('panelProvider'), category: t('panelCategory'), event: t('panelGroupEvent'),
  };
  const orderLabels = {
    quality: t('panelOrderQuality'), manual: t('panelOrderManual'), name: t('panelOrderName'), source: t('panelOrderSource'),
  };
  // Progress counts the rows this run probes; cached rows are neither done nor queued.
  const { running, queuedDone: doneCount, queuedTotal: total, elapsedSec } = probe;
  const eta = running ? estimateRemainingSeconds(elapsedSec, doneCount, total) : null;
  const canSend = canSendToSlot(2);
  const hasSearch = Boolean(query.trim() || rows.length || running);

  const sectionsFor = (bucket: MatchBucket, groups: typeof buckets[number]['groups']) => groups.map((section) => {
    const key = manualKey(query, scope, group, matchMode ? `${bucket}:${section.id}` : section.id);
    const saved = manualOrders[key] ?? [];
    const ordered = orderRows(section.rows, order, saved);
    const best = group === 'none' ? undefined : (order === 'quality' ? ordered : orderRows(section.rows, 'quality'))[0];
    const name = section.label || t('panelUnknownProvider');
    const manual = order === 'manual';
    // Copies of one station show as one row (its best probed copy); the others open under it.
    const stations = collapseStations(ordered);
    const leads = stations.map((station) => station.row);
    const keys = manual ? leads.map((row) => row.key) : [];
    const move = (id: string, target: number) => {
      const next = moveManualRow(saved, keys, id, target);
      if (next !== saved) setManualOrder(key, next);
    };
    const rowFor = (row: SearchRow, extra: Partial<Parameters<typeof ResultRow>[0]>) => (
      <ResultRow key={row.key} row={row} color={providerStyles.colorFor(row.sourceId)}
        probing={Boolean(probe.probingIds[row.channel.stream_id])} canSend={canSend} compact={isCompact}
        onPlay={() => onPlayMain(row.channel)} onSend={() => onSendToSlot(2, row.channel)}
        onReprobe={() => probe.reprobe(row.channel)} {...extra} />
    );
    const resultRows = stations.flatMap(({ key: station, row, variants }, index) => {
      // Not the lead row's key: a probe can make another copy the lead while the copies are open.
      const stationId = `${bucket}|${section.id}|${station}`;
      const open = expanded.has(stationId);
      // One copy more than the limit is shown instead of a button that hides a single row.
      const always = !matchMode || bucket === 'other' ? 0 : variants.length <= MATCH_COPIES_SHOWN + 1 ? variants.length : MATCH_COPIES_SHOWN;
      const hidden = variants.length - always;
      return [
        rowFor(row, {
          manual: manual ? {
            onMoveBy: (delta) => move(row.key, index + delta),
            onPin: () => setManualOrder(key, pinFirst(mergeManualOrder(saved, keys), new Set([row.key]))),
          } : undefined,
          variants: hidden ? { count: variants.length, expanded: open, onToggle: () => toggleExpanded(stationId) } : undefined,
        }),
        ...(open ? variants : variants.slice(0, always)).map((v) => rowFor(v, { variant: true })),
        ...(always && hidden && !open ? [(
          <button type="button" key={`${row.key}:all`} className="spp-chip spp-show-copies" onClick={() => toggleExpanded(stationId)}>
            {tSports('streamShowAll', { count: hidden })}
          </button>
        )] : []),
      ];
    });
    const heading = (
      <div className="spp-group-heading" role={group === 'none' ? undefined : 'heading'}
        aria-level={group === 'none' ? undefined : 3}>
        {group === 'provider' && <ProviderTag sourceId={section.id} name={name} color={providerStyles.colorFor(section.id)} />}
        {group === 'category' && <CategoryChip label={section.label || t('panelUncategorized')} />}
        {group === 'event' && <span>{section.label || t('panelNoEvent')}</span>}
        {group !== 'none' && <span className="spp-group-count">{t('panelResults', { count: stations.length })}</span>}
        {best?.probe && statusOf(best) === 'alive' && (
          <span className="spp-group-quality">{t('panelBest')} <QualityChips probe={best.probe} /></span>
        )}
        {manual && <button type="button" className="spp-chip" disabled={!saved.length}
          onClick={() => setManualOrder(key, [])}>{t('panelResetOrder')}</button>}
      </div>
    );
    return {
      // Counted per station, as the rows show them.
      id: section.id, name, heading, rowCount: stations.length, ordered,
      rows: manual ? <ManualRows key={key} rows={leads} onMove={move}>{resultRows}</ManualRows> : resultRows,
    };
  });
  const renderSections = (sections: ReturnType<typeof sectionsFor>) => (
    group === 'provider' ? <ProviderPanes panes={sections} /> : sections.map((section) => (
      <section key={section.id}>
        {(group !== 'none' || order === 'manual') && section.heading}
        {section.rows}
      </section>
    ))
  );
  const bucketSections = buckets.map(({ bucket, groups }) => ({ bucket, sections: sectionsFor(bucket, groups) }));
  const empty = bucketSections.length === 0;
  // Filters stay across searches, so a new search says how many rows they hide instead of looking empty.
  const hiddenCount = currentRows.length - filteredRows.length;
  // After a ranking run: the best alive row on screen, "Showing this match" before "Might show it".
  const bestRow = !running && probe.endedAt !== null
    ? bestPlayableRow(bucketSections.map(({ sections }) => sections.flatMap((section) => section.ordered)))
    : undefined;

  return (
    <div ref={root} className={`search-probe-panel${isCompact ? ' spp-compact' : ''}`}>
      <header className="spp-header">
        <div className="spp-header-line">
          <div className="spp-summary">
            {query && <strong title={query}>{query}</strong>}
            {hasSearch && <span>{t('panelResults', { count: rows.length })}</span>}
          </div>
          {bestRow && (
            <button type="button" className="spp-primary spp-play-best" title={bestRow.name} onClick={() => onPlayMain(bestRow.channel)}>
              {t('panelPlayBest')}
            </button>
          )}
          <button type="button" className="spp-primary" disabled={!running && (!rows.length || matchLoading)} onClick={() => {
            if (running) probe.stop();
            else {
              setOrder(orderAfterRank(order));
              // Rows on screen first, one copy per station; the provider queues keep their connection limits.
              const shown = bucketSections.flatMap(({ sections }) => sections.flatMap((section) => section.ordered));
              void probe.start(probeOrder(shown, currentRows).map((row) => row.channel));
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

      {matchMode && rows.length > 0 && <StreamLanguageFilter />}
      {hiddenCount > 0 && (
        <p className="spp-hidden-note" role="status">
          {t('panelHiddenByFilters', { count: hiddenCount })}
          <button type="button" className="spp-chip" onClick={() => {
            setFilters(emptyPanelFilters);
            useSportsStreamFilterStore.getState().clearLanguageGroups();
          }}>{t('panelClearHidden')}</button>
        </p>
      )}
      {matchLoading && <p className="spp-empty spp-match-loading">{t('panelMatchLoading')}</p>}
      {!matchMode && group === 'provider' && !empty ? renderSections(bucketSections[0].sections) : (
        <div className="spp-results">
          {empty && !matchLoading && (
            <p className="spp-empty">{!hasSearch ? t('panelHint') : rows.length ? t('rankEmpty') : t('panelNoResults')}</p>
          )}
          {matchMode ? bucketSections.map(({ bucket, sections }) => (
            <section key={bucket} className={`spp-match-group spp-match-${bucket}`} aria-label={bucketLabels[bucket]}>
              <h3 className="spp-match-heading">
                {bucketLabels[bucket]}
                <span className="spp-group-count">{t('panelResults', { count: sections.reduce((n, s) => n + s.rowCount, 0) })}</span>
              </h3>
              {renderSections(sections)}
            </section>
          )) : bucketSections.flatMap(({ sections }) => renderSections(sections))}
        </div>
      )}
    </div>
  );
}
