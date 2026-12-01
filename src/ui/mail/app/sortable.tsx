"use client";

import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useEffect, useState } from "react";

/**
 * A vertical list whose rows are dragged into a new order, as the app sidebar's are. A drag
 * starts after a few pixels, so a click is still a click. The new order shows at once; the
 * caller saves it and hands back the saved order.
 */
export function SortableList<T extends { id: string }>({
  items,
  onReorder,
  render,
  disabled,
}: {
  items: T[];
  onReorder: (ids: string[]) => void;
  render: (item: T) => React.ReactNode;
  disabled?: boolean;
}) {
  const [order, setOrder] = useState(() => items.map((i) => i.id));
  const key = items.map((i) => i.id).join(",");
  useEffect(() => setOrder(items.map((i) => i.id)), [key]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const byId = new Map(items.map((i) => [i.id, i]));
  const shown = order.map((id) => byId.get(id)).filter((i): i is T => !!i);
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const next = arrayMove(order, order.indexOf(String(active.id)), order.indexOf(String(over.id)));
    setOrder(next);
    onReorder(next);
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis]}
      onDragEnd={onDragEnd}
    >
      <SortableContext items={order} strategy={verticalListSortingStrategy} disabled={disabled}>
        <ul>
          {shown.map((item) => (
            <SortableRow key={item.id} id={item.id}>
              {render(item)}
            </SortableRow>
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

function SortableRow({ id, children }: { id: string; children: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
  });
  return (
    <li
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
        zIndex: isDragging ? 10 : undefined,
        opacity: isDragging ? 0.85 : undefined,
      }}
      className="group/view relative"
      {...attributes}
      {...listeners}
      tabIndex={-1}
    >
      {children}
    </li>
  );
}
