import { useTranslation } from 'react-i18next';
import './SearchProbePanel.css';

export function SearchProbePanel() {
  const { t } = useTranslation('common');
  return <div className="search-probe-panel">{t('searchProbePanelHint')}</div>;
}
