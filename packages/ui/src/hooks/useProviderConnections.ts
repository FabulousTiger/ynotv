import { useSyncExternalStore } from 'react';
import { connections } from '../services/connectionManager';

export function useProviderConnections() {
  return useSyncExternalStore(connections.subscribe, connections.snapshot);
}
