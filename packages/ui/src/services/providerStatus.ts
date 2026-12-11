import type { ConnectionManager } from './connectionManager';

type ConnectionStatus = ReturnType<ConnectionManager['snapshot']>[string];
type StatusLabel = 'panelConnectionFree' | 'panelConnectionInUse' | 'panelConnectionCount';

export function formatProviderStatus(
  connection: ConnectionStatus | undefined,
  lastSynced: Date | string | undefined,
  locale: string,
  translate: (key: StatusLabel, counts?: { used: number; limit: number }) => string,
) {
  const used = connection ? connection.playing.length + Number(connection.probing) : 0;
  const limit = connection?.limit;
  const state = used === 0
    ? translate('panelConnectionFree')
    : limit == null ? translate('panelConnectionInUse') : translate('panelConnectionCount', { used, limit });
  const date = lastSynced == null ? undefined : new Date(lastSynced);
  const synced = date && Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(date)
    : undefined;
  return { state, synced };
}
