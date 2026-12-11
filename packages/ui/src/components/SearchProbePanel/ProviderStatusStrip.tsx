import { useTranslation } from 'react-i18next';
import { useProviderConnections } from '../../hooks/useProviderConnections';
import { useSyncStatus } from '../../hooks/useChannels';
import type { ProviderStyles } from '../../hooks/useProviderStyles';
import { formatProviderStatus } from '../../services/providerStatus';
import type { SearchRow } from '../../services/searchModel';
import { ProviderTag } from '../ProviderTag';

export function ProviderStatusStrip({ rows, providerStyles }: { rows: SearchRow[]; providerStyles: ProviderStyles }) {
  const { t, i18n } = useTranslation('probe');
  const connections = useProviderConnections();
  const sync = new Map(useSyncStatus().map(({ source_id, last_synced }) => [source_id, last_synced]));
  const providers = new Map(rows.map(({ sourceId, providerName }) => [sourceId, providerName]));
  return (
    <ul className="spp-provider-status" aria-label={t('panelProviderStatus')}>
      {[...providers].map(([id, name]) => {
        const { state, synced } = formatProviderStatus(
          Object.prototype.hasOwnProperty.call(connections, id) ? connections[id] : undefined,
          sync.get(id),
          i18n.resolvedLanguage || i18n.language || 'en',
          (key, counts) => t(key, counts),
        );
        return (
          <li key={id}>
            <ProviderTag sourceId={id} name={name || t('panelUnknownProvider')} color={providerStyles.colorFor(id)} compact />
            <span>{state}</span>
            {synced && <span>{t('panelLastSync', { time: synced })}</span>}
          </li>
        );
      })}
    </ul>
  );
}
