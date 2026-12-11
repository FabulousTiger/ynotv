export const MIN_PANE_HEIGHT = 112;

export function splitPaneHeights(weights: readonly number[], available: number): number[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const extra = Math.max(0, available - weights.length * MIN_PANE_HEIGHT);
  return weights.map((weight) => MIN_PANE_HEIGHT + extra * (total ? weight / total : 1 / weights.length));
}

export function resizeSplitPanes(weights: readonly number[], available: number, before: number, after: number, delta: number): number[] {
  const heights = splitPaneHeights(weights, available);
  const first = heights[before] - MIN_PANE_HEIGHT;
  const second = heights[after] - MIN_PANE_HEIGHT;
  const extra = first + second;
  const change = Math.min(second, Math.max(-first, delta));
  if (!extra || !change) return [...weights];

  const next = weights.some(Boolean) ? [...weights] : weights.map(() => 1);
  const pairWeight = next[before] + next[after];
  next[before] = pairWeight * ((first + change) / extra);
  next[after] = pairWeight - next[before];
  return next;
}
