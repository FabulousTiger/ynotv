import { useId, type ReactNode } from 'react';
import { DndContext, PointerSensor, pointerWithin, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { useTranslation } from 'react-i18next';
import type { SearchRow } from '../../services/searchModel';

interface ManualRowsProps {
  rows: SearchRow[];
  onMove: (key: string, target: number) => void;
  children: ReactNode;
}

export function ManualRows({ rows, onMove, children }: ManualRowsProps) {
  const { t } = useTranslation('probe');
  const id = useId();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const keys = rows.map((row) => row.key);
  return (
    <DndContext id={id} sensors={sensors} collisionDetection={pointerWithin}
      accessibility={{
        screenReaderInstructions: { draggable: t('panelReorderInstructions') },
        announcements: {
          onDragStart: () => undefined,
          onDragOver: () => undefined,
          onDragCancel: () => undefined,
          onDragEnd: ({ active, over }) => over && active.id !== over.id
            ? t('panelRowMoved', { name: rows.find((row) => row.key === active.id)?.name, position: keys.indexOf(String(over.id)) + 1 })
            : undefined,
        },
      }}
      onDragEnd={({ active, over }) => {
        if (over) onMove(String(active.id), keys.indexOf(String(over.id)));
      }}>
      <SortableContext items={keys} strategy={verticalListSortingStrategy}>{children}</SortableContext>
    </DndContext>
  );
}
