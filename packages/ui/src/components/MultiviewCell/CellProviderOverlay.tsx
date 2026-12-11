import { useTranslation } from 'react-i18next';
import { db } from '../../db';
import { useCurrentProgram } from '../../hooks/useChannels';
import { useProviderStyles } from '../../hooks/useProviderStyles';
import { useLiveQuery } from '../../hooks/useSqliteLiveQuery';
import { categoryLabelFor } from '../../services/categoryLabel';
import type { SlotIdentity } from '../../services/slotTarget';
import { useSettingsStore } from '../../stores/settingsStore';
import { ProviderTag } from '../ProviderTag';
import { CellProviderTag } from './CellProviderTag';

type StreamState = 'playing' | 'buffering' | 'paused' | 'unavailable' | 'idle';

export interface CellProviderDetails {
  categoryNames: Map<string, string> | null;
  connectionLimit?: number;
  usingLease: boolean;
}

interface CellProviderOverlayProps extends CellProviderDetails {
  identity?: SlotIdentity | null;
  sourceName: string | null;
  channelName: string | null;
  state: StreamState;
}

export function CellProviderOverlay({
  identity, sourceName, channelName, state, categoryNames, connectionLimit, usingLease,
}: CellProviderOverlayProps) {
  const { t } = useTranslation('player');
  const enabled = useSettingsStore((s) => s.multiviewProviderTag);
  const styles = useProviderStyles();
  const sourceId = identity?.sourceId;
  const streamId = identity?.streamId;
  const storedChannel = useLiveQuery(
    () => streamId ? db.channels.get(streamId) : undefined,
    [streamId],
    undefined,
    0,
    'channels',
  );
  const channel = storedChannel?.source_id === sourceId && storedChannel?.stream_id === streamId ? storedChannel : undefined;
  const programme = useCurrentProgram(channel?.stream_id ?? null);
  const category = channel ? categoryLabelFor(channel, categoryNames) : null;
  const name = (sourceId && styles.nameFor(sourceId)) || sourceName || t('cellProvider.unknown');
  const color = sourceId ? styles.colorFor(sourceId) : undefined;
  const warning = connectionLimit === undefined ? undefined : t('cellProvider.conflict', { count: connectionLimit });

  return (
    <>
      {sourceId && color && (
        <CellProviderTag enabled={enabled} sourceId={sourceId} name={name} color={color} warning={warning} />
      )}
      <div className="multiview-provider-details">
        {(channelName || channel?.name) && <strong>{channelName || channel?.name}</strong>}
        {(sourceId || sourceName) && (
          <div className="multiview-provider-detail-name">
            {sourceId && enabled ? <ProviderTag sourceId={sourceId} name={name} color={color} compact /> : name}
          </div>
        )}
        {category && <div>{category}</div>}
        {programme?.stream_id === streamId && programme?.title && <div>{programme.title}</div>}
        <div>{t(`cellProvider.${state}`)}{usingLease && <> · {t('cellProvider.usingLease')}</>}</div>
        {warning && <div className="multiview-provider-conflict">{warning}</div>}
      </div>
    </>
  );
}
