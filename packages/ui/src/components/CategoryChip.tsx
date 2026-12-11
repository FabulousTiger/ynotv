import './ProviderTag.css';

export function CategoryChip({ label }: { label: string | null }) {
  if (!label) return null;

  return <span className="category-chip" title={label}>{label}</span>;
}
