export const PROVIDER_PALETTE = [
  '#f97316', '#06b6d4', '#a855f7', '#22c55e',
  '#ec4899', '#3b82f6', '#eab308', '#ef4444',
] as const;

export function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && value.length === 7 && /^#[0-9a-f]{6}$/i.test(value);
}

export function resolveProviderColor(
  sourceId: string,
  overrides: Readonly<Record<string, string | undefined>> | undefined,
  orderedSourceIds: readonly string[],
): string {
  const override = overrides?.[sourceId];
  if (isValidHexColor(override)) return override;

  const index = orderedSourceIds.indexOf(sourceId);
  if (index >= 0) return PROVIDER_PALETTE[index % PROVIDER_PALETTE.length];

  let hash = 0;
  for (let i = 0; i < sourceId.length; i += 1) {
    hash = (Math.imul(hash, 31) + sourceId.charCodeAt(i)) >>> 0;
  }
  return PROVIDER_PALETTE[hash % PROVIDER_PALETTE.length];
}

export function providerTagStyle(color: string): { '--c': string } {
  return { '--c': color };
}
