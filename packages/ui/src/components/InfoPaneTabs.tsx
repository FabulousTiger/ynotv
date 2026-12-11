import { useTranslation } from 'react-i18next';
import type { SearchPanelTab } from '../stores/searchPanelStore';
import './InfoPaneTabs.css';

interface InfoPaneTabsProps {
  id: string;
  tab: SearchPanelTab;
  onTabChange: (tab: SearchPanelTab) => void;
}

const tabs = ['info', 'search'] as const;

export function InfoPaneTabs({ id, tab, onTabChange }: InfoPaneTabsProps) {
  const { t } = useTranslation('common');
  const labels = { info: t('infoPaneTabInfo'), search: t('infoPaneTabSearch') };

  return (
    <div className="info-pane-tabs" role="tablist" aria-label={t('infoPaneTabsLabel')}>
      {tabs.map((target) => (
        <button
          key={target}
          id={`${id}-${target}`}
          type="button"
          role="tab"
          aria-selected={tab === target}
          aria-controls={`${id}-panel`}
          tabIndex={tab === target ? 0 : -1}
          className="info-pane-tab"
          onClick={() => onTabChange(target)}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            event.stopPropagation();
            const otherTab = target === 'info' ? 'search' : 'info';
            event.currentTarget.ownerDocument.getElementById(`${id}-${otherTab}`)?.focus();
          }}
        >
          {labels[target]}
        </button>
      ))}
    </div>
  );
}
