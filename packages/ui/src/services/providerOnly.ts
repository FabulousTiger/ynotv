export function isProviderOnlyHidden(view: string, providerOnly: boolean): boolean {
  return providerOnly && (view === 'stremio' || view === 'strem' || view === 'nuvio');
}

export function visibleViews<T extends string | { id: string }>(all: readonly T[], providerOnly: boolean): T[] {
  return all.filter(view => !isProviderOnlyHidden(typeof view === 'string' ? view : view.id, providerOnly));
}

export function fallbackView<T extends string>(view: T, providerOnly: boolean): T | 'guide' {
  return isProviderOnlyHidden(view, providerOnly) ? 'guide' : view;
}
