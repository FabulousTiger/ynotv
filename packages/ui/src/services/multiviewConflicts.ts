interface MultiviewConflictCell {
  id: number;
  sourceId?: string;
  active: boolean;
  visible: boolean;
}

export function multiviewConflicts(
  cells: readonly MultiviewConflictCell[],
  limitFor: (sourceId: string) => number | null | undefined,
): Set<number> {
  const slotsBySource = new Map<string, number[]>();
  for (const { id, sourceId, active, visible } of cells) {
    if (!active || !visible || !sourceId) continue;
    const slots = slotsBySource.get(sourceId) ?? [];
    slots.push(id);
    slotsBySource.set(sourceId, slots);
  }

  const conflicts = new Set<number>();
  for (const [sourceId, slots] of slotsBySource) {
    const limit = limitFor(sourceId);
    if (limit != null && slots.length > limit) {
      for (const id of slots) conflicts.add(id);
    }
  }
  return conflicts;
}
