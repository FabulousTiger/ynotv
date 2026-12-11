import { ProviderTag } from '../ProviderTag';

interface CellProviderTagProps {
  enabled: boolean;
  sourceId: string;
  name: string;
  color: string;
  warning?: string;
}

export function CellProviderTag({ enabled, sourceId, name, color, warning }: CellProviderTagProps) {
  if (!enabled) return null;
  return (
    <div className={warning ? 'multiview-provider-tag multiview-provider-warning' : 'multiview-provider-tag'}>
      <ProviderTag sourceId={sourceId} name={name} color={color} compact title={warning} />
    </div>
  );
}
