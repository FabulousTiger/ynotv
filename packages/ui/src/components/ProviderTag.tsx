import type { CSSProperties } from 'react';
import { defaultProviderStyles } from '../hooks/useProviderStyles';
import { providerTagStyle } from '../services/providerStyle';
import './ProviderTag.css';

interface ProviderTagProps {
  sourceId: string;
  name?: string | null;
  color?: string;
  compact?: boolean;
  title?: string;
}

export function ProviderTag({ sourceId, name, color = defaultProviderStyles.colorFor(sourceId), compact, title }: ProviderTagProps) {
  const label = name === undefined ? defaultProviderStyles.nameFor(sourceId) : name;
  if (!label?.trim()) return null;

  return (
    <span
      className={compact ? 'provider-tag provider-tag-compact' : 'provider-tag'}
      style={providerTagStyle(color) as CSSProperties}
      title={title ?? label}
    >
      <span className="provider-tag-dot" aria-hidden="true" />
      <span className="provider-tag-name">{label}</span>
    </span>
  );
}
