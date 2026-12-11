import { parseCategoryIds } from '../utils/channelPath';

export function categoryLabelFor(
  channel: { category_ids?: unknown; source_category_display?: string; source_id?: string },
  nameMap: Map<string, string> | null,
): string | null {
  const raw = channel.category_ids;
  const [id] = parseCategoryIds(Array.isArray(raw) || typeof raw === 'string' ? raw : undefined);
  if (id && nameMap) {
    const prefix = channel.source_id ? `${channel.source_id}_` : '';
    let label: string | undefined;
    if (prefix && id.startsWith(prefix)) {
      label = nameMap.get(id) || nameMap.get(id.slice(prefix.length));
    } else {
      label = (prefix && nameMap.get(prefix + id)) || nameMap.get(id);
    }
    if (label) return label;
  }
  return channel.source_category_display?.split('→').pop()?.trim() || null;
}
