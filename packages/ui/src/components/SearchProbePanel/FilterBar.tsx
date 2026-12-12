import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ProviderStyles } from '../../hooks/useProviderStyles';
import { statusOf, type SearchRow } from '../../services/searchModel';
import { HIGH_FPS_MIN } from '../../services/probeRank';
import {
  emptyPanelFilters, panelMatches, panelStatuses, type SearchPanelFilters,
} from '../../stores/searchPanelStore';
import { ProviderTag } from '../ProviderTag';

interface FilterBarProps {
  rows: SearchRow[];
  filters: SearchPanelFilters;
  onChange: (filters: SearchPanelFilters) => void;
  providerStyles: ProviderStyles;
  compact?: boolean;
  children?: ReactNode;
}

function Chip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" className="spp-chip" aria-pressed={selected} onClick={onClick}>{children}</button>;
}

function toggle<T>(values: T[], value: T): T[] {
  return values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
}

function countBy<T>(rows: SearchRow[], keyFor: (row: SearchRow) => T) {
  const counts = new Map<T, number>();
  for (const row of rows) {
    const key = keyFor(row);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function FilterBar(props: FilterBarProps) {
  const { t } = useTranslation('probe');
  if (!props.compact) return <><FilterControls {...props} />{props.children}</>;
  const { providers, match, status, categories, highFps, hd } = props.filters;
  const count = providers.length + match.length + status.length + categories.length + Number(highFps) + Number(hd);
  return (
    <details className="spp-filter-dropdown">
      <summary className="spp-chip">{t('panelActiveFilters', { count })}</summary>
      <FilterControls {...props} />
      {props.children}
    </details>
  );
}

function FilterControls({ rows, filters, onChange, providerStyles }: FilterBarProps) {
  const { t } = useTranslation('probe');
  const providers = countBy(rows, (row) => row.sourceId);
  const names = new Map(rows.map((row) => [row.sourceId, row.providerName]));
  const matches = countBy(rows, (row) => row.match);
  const statuses = countBy(rows, statusOf);
  const categories = countBy(rows, (row) => row.categoryLabel);
  const matchLabels = { live: t('panelAiring'), upcoming: t('panelUpcoming'), name: t('panelNameOnly') };
  const statusLabels = { alive: t('panelAlive'), dead: t('panelDead'), waiting: t('panelWaiting') };
  const counted = (label: string, count: number) => t('panelCountedLabel', { label, count });
  const selectedCategory = filters.categories[0];
  const categoryOptions = [...categories.keys()].sort((a, b) => a.localeCompare(b));
  if (selectedCategory !== undefined && !categories.has(selectedCategory)) categoryOptions.push(selectedCategory);

  return (
    <div className="spp-controls">
      {providers.size > 0 && (
        <div className="spp-control-line" role="group" aria-label={t('panelProvider')}>
          <span>{t('panelProvider')}</span>
          {[...providers].map(([id, count]) => (
            <Chip key={id} selected={filters.providers.includes(id)}
              onClick={() => onChange({ ...filters, providers: toggle(filters.providers, id) })}>
              <ProviderTag sourceId={id} name={counted(names.get(id) || t('panelUnknownProvider'), count)}
                color={providerStyles.colorFor(id)} />
            </Chip>
          ))}
        </div>
      )}
      <div className="spp-control-line" role="group" aria-label={t('panelMatch')}>
        <span>{t('panelMatch')}</span>
        {panelMatches.map((kind) => (
          <Chip key={kind} selected={filters.match.includes(kind)}
            onClick={() => onChange({ ...filters, match: toggle(filters.match, kind) })}>
            {counted(matchLabels[kind], matches.get(kind) ?? 0)}
          </Chip>
        ))}
      </div>
      <div className="spp-control-line" role="group" aria-label={t('panelShow')}>
        <span>{t('panelShow')}</span>
        {panelStatuses.map((status) => (
          <Chip key={status} selected={filters.status.includes(status)}
            onClick={() => onChange({ ...filters, status: toggle(filters.status, status) })}>
            {counted(statusLabels[status], statuses.get(status) ?? 0)}
          </Chip>
        ))}
        <Chip selected={filters.highFps} onClick={() => onChange({ ...filters, highFps: !filters.highFps })}>
          {counted(t('panelHighFps'), rows.filter((row) => (row.probe?.fps ?? 0) >= HIGH_FPS_MIN).length)}
        </Chip>
        <Chip selected={filters.hd} onClick={() => onChange({ ...filters, hd: !filters.hd })}>
          {counted(t('panelHD'), rows.filter((row) => (row.probe?.height ?? 0) >= 1080).length)}
        </Chip>
        <label className="spp-control-line">
          {t('panelCategory')}
          <select
            value={selectedCategory === undefined ? '' : JSON.stringify(selectedCategory)}
            onChange={(event) => {
              const category = categoryOptions.find((label) => JSON.stringify(label) === event.target.value);
              onChange({ ...filters, categories: category === undefined ? [] : [category] });
            }}
          >
            <option value="">{counted(t('panelAllCategories'), categories.size)}</option>
            {categoryOptions.map((label) => (
              <option key={label} value={JSON.stringify(label)}>
                {counted(label || t('panelUncategorized'), categories.get(label) ?? 0)}
              </option>
            ))}
          </select>
        </label>
        {Boolean(filters.providers.length || filters.match.length || filters.status.length ||
          filters.categories.length || filters.highFps || filters.hd) && (
          <button type="button" className="spp-chip" onClick={() => onChange(emptyPanelFilters)}>
            {t('panelClearFilters')}
          </button>
        )}
      </div>
    </div>
  );
}
