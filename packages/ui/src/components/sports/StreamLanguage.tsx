// Language tag next to a suggested stream, and the Norwegian / Scandinavian / English filter chips.
import { memo, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LANGUAGE_GROUPS, filterByLanguage, languageTag, type LanguageGroup } from '../../services/sports/channelLabels';
import { useSportsStreamFilterStore } from '../../stores/sportsStreamFilterStore';
import i18n from '../../i18n';
import './StreamLanguage.css';

const GROUP_KEYS = {
  no: 'streamLanguageNo',
  scandinavian: 'streamLanguageScandinavian',
  en: 'streamLanguageEn',
} as const satisfies Record<LanguageGroup, string>;

/** Hover text for a suggested stream: name, why it is suggested, how many copies were folded in. */
export function streamTitle(channel: { name: string; matchReason?: string; variantCount?: number }): string {
  const parts = [channel.name];
  if (channel.matchReason) parts.push(channel.matchReason);
  if (channel.variantCount) parts.push(i18n.t('sports:streamCopies', { count: channel.variantCount }));
  return parts.join(' · ');
}

/** Rows shown before "Show all": the unfiltered list (15 at most) always fits. */
export const STREAM_CAP = 15;

/** The first `cap` rows unless expanded, and how many are hidden. */
export function capStreams<T>(items: T[], expanded: boolean, cap = STREAM_CAP): { shown: T[]; hidden: number } {
  if (expanded || items.length <= cap) return { shown: items, hidden: 0 };
  return { shown: items.slice(0, cap), hidden: items.length - cap };
}

/** Streams filtered by the saved language choice. */
export function useLanguageFilteredStreams<T extends { language?: string }>(streams: T[] | null | undefined): T[] | null {
  const groups = useSportsStreamFilterStore((s) => s.languageGroups);
  return streams ? filterByLanguage(streams, groups) : null;
}

/** Filtered streams capped at STREAM_CAP; the list folds again when the filter or the row count changes. */
export function useCappedStreams<T>(streams: T[] | null): { shown: T[] | null; hidden: number; showAll: () => void } {
  const groups = useSportsStreamFilterStore((s) => s.languageGroups);
  const key = `${groups.join(',')}:${streams?.length ?? 0}`;
  const [expandedFor, setExpandedFor] = useState<string | null>(null);
  const expanded = expandedFor === key;
  const showAll = useCallback(() => setExpandedFor(key), [key]);
  if (!streams) return { shown: null, hidden: 0, showAll };
  return { ...capStreams(streams, expanded), showAll };
}

export const StreamShowAll = memo(function StreamShowAll({ hidden, onClick }: { hidden: number; onClick: () => void }) {
  const { t } = useTranslation('sports');
  if (hidden <= 0) return null;
  return (
    <button type="button" className="gc-lang-chip gc-show-all" onClick={(e) => { e.stopPropagation(); onClick(); }}>
      {t('streamShowAll', { count: hidden })}
    </button>
  );
});

export const StreamLanguageTag = memo(function StreamLanguageTag({ language, region }: { language?: string; region?: string }) {
  const { t } = useTranslation('sports');
  const tag = languageTag(language, region);
  if (!tag) return null;
  return (
    <span className="gc-lang-tag" title={t('streamLanguageTagTitle', { tag })}>
      {tag}
    </span>
  );
});

export const StreamLanguageFilter = memo(function StreamLanguageFilter() {
  const { t } = useTranslation('sports');
  const groups = useSportsStreamFilterStore((s) => s.languageGroups);
  const toggle = useSportsStreamFilterStore((s) => s.toggleLanguageGroup);
  const clear = useSportsStreamFilterStore((s) => s.clearLanguageGroups);
  return (
    <div className="gc-lang-filter" role="group" aria-label={t('streamLanguageLabel')} onClick={(e) => e.stopPropagation()}>
      <button type="button" className={`gc-lang-chip ${groups.length === 0 ? 'active' : ''}`} aria-pressed={groups.length === 0} onClick={clear}>
        {t('streamLanguageAll')}
      </button>
      {LANGUAGE_GROUPS.map((g) => (
        <button
          key={g}
          type="button"
          className={`gc-lang-chip ${groups.includes(g) ? 'active' : ''}`}
          aria-pressed={groups.includes(g)}
          onClick={() => toggle(g)}
        >
          {t(GROUP_KEYS[g])}
        </button>
      ))}
    </div>
  );
});
