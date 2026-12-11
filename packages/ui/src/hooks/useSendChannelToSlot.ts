import { useCallback } from 'react';
import { displaySourceName, identityOf, isSendableSlot, type SendChannelToSlot } from '../services/slotTarget';
import { resolvePlayUrl } from '../services/stream-resolver';
import type { useLayoutPersistence } from './useLayoutPersistence';

export function useSendChannelToSlot(
  { getLayout, sendToSlot }: Pick<ReturnType<typeof useLayoutPersistence>, 'getLayout' | 'sendToSlot'>,
  sourceNames: Map<string, string> | null,
): SendChannelToSlot {
  return useCallback(async (slotId, channel) => {
    if (!isSendableSlot(slotId, getLayout())) return false;

    let url = channel.direct_url ?? '';
    let sourceName = sourceNames ? displaySourceName(channel.source_id, sourceNames) : null;
    try {
      const resolved = await resolvePlayUrl(channel.source_id, url);
      url = resolved.url;
      if (resolved.sourceName?.trim() && resolved.sourceName !== channel.source_id) {
        sourceName = resolved.sourceName;
      }
    } catch (err) {
      console.error('[Multiview] Failed to resolve multiview URL:', err);
    }

    if (!isSendableSlot(slotId, getLayout())) return false;
    await sendToSlot(slotId, channel.alias || channel.name, url, sourceName, identityOf(channel));
    return true;
  }, [getLayout, sendToSlot, sourceNames]);
}
