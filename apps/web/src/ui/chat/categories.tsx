"use client";

import { CHAT_CATEGORY_NAME_MAX, type ChatCategory, type ChatRoomSummary } from "@/lib/chat/types";
import { ApiError, apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { GripVertical, Plus, Trash2 } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useEffect, useState } from "react";
import { useChat } from "./store";
import { isComposingKey } from "./keys";

/**
 * Arranging the workspace's channel categories (admins): add, rename in place, drag to
 * reorder, delete. Every change is saved as it is made and reaches everyone's sidebar.
 */
export function ManageCategoriesDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const chat = useChat();
  const { toast } = useToast();
  const confirm = useConfirm();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const categories = chat.categories;
  // Every channel this admin can see, not only those they joined, for the counts.
  const [channels, setChannels] = useState<ChatRoomSummary[] | null>(null);
  useEffect(() => {
    if (!open) return;
    apiGet<{ channels: ChatRoomSummary[] }>("/api/chat/browse")
      .then((res) => setChannels(res.channels))
      .catch(() => setChannels(null));
  }, [open]);
  const counts = new Map<string, number>();
  for (const r of channels ?? chat.rooms ?? [])
    if (r.categoryId) counts.set(r.categoryId, (counts.get(r.categoryId) ?? 0) + 1);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const fail = (e: unknown, fallback: string) =>
    toast(e instanceof ApiError ? e.message : fallback, { tone: "error" });

  const add = async () => {
    const value = name.replace(/\s+/g, " ").trim();
    if (!value) return;
    setBusy(true);
    try {
      const res = await apiPost<{ category: ChatCategory }>("/api/chat/categories", {
        name: value,
      });
      chat.setCategories([...categories, res.category]);
      setName("");
    } catch (e) {
      fail(e, "Couldn’t add that category");
    } finally {
      setBusy(false);
    }
  };

  const rename = async (category: ChatCategory, next: string) => {
    const value = next.replace(/\s+/g, " ").trim();
    if (!value || value === category.name) return;
    chat.setCategories(categories.map((c) => (c.id === category.id ? { ...c, name: value } : c)));
    try {
      await apiPatch(`/api/chat/categories/${category.id}`, { name: value });
    } catch (e) {
      chat.setCategories(categories);
      fail(e, "Couldn’t rename it");
    }
  };

  const remove = async (category: ChatCategory) => {
    const n = counts.get(category.id) ?? 0;
    const ok = await confirm({
      title: `Delete ${category.name}?`,
      description:
        n > 0
          ? "Its channels stay, without a category."
          : "Nothing is in it, so nothing else changes.",
      confirmLabel: "Delete category",
    });
    if (!ok) return;
    chat.setCategories(categories.filter((c) => c.id !== category.id));
    try {
      await apiDelete(`/api/chat/categories/${category.id}`);
      void chat.refresh();
    } catch (e) {
      chat.setCategories(categories);
      fail(e, "Couldn’t delete it");
    }
  };

  const onDragEnd = async ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = categories.findIndex((c) => c.id === active.id);
    const to = categories.findIndex((c) => c.id === over.id);
    const next = arrayMove(categories, from, to).map((c, position) => ({ ...c, position }));
    chat.setCategories(next);
    try {
      await apiPatch("/api/chat/categories", { order: next.map((c) => c.id) });
    } catch (e) {
      chat.setCategories(categories);
      fail(e, "Couldn’t reorder them");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={480}>
        <DialogHeader
          title="Channel categories"
          description="Group the workspace’s channels under headings, for everyone. Channels without one sit at the top."
        />
        <DialogBody className="flex flex-col gap-3">
          {categories.length ? (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              modifiers={[restrictToVerticalAxis, restrictToParentElement]}
              onDragEnd={(e) => void onDragEnd(e)}
            >
              <SortableContext
                items={categories.map((c) => c.id)}
                strategy={verticalListSortingStrategy}
              >
                <ul className="flex flex-col gap-1" aria-label="Categories">
                  {categories.map((c) => (
                    <CategoryRow
                      key={c.id}
                      category={c}
                      count={counts.get(c.id) ?? 0}
                      onRename={(next) => void rename(c, next)}
                      onRemove={() => void remove(c)}
                    />
                  ))}
                </ul>
              </SortableContext>
            </DndContext>
          ) : (
            <p className="rounded-[8px] bg-[var(--bg-secondary)] px-3 py-4 text-center text-[13px] text-[var(--text-secondary)]">
              No categories yet. Add one, then move channels into it from a channel’s settings or
              its right-click menu.
            </p>
          )}
          <div className="flex items-center gap-2">
            <Input
              value={name}
              maxLength={CHAT_CATEGORY_NAME_MAX}
              placeholder="New category, e.g. Projects"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !isComposingKey(e)) void add();
              }}
              aria-label="New category name"
            />
            <Button
              variant="outline"
              onClick={() => void add()}
              disabled={!name.trim()}
              loading={busy}
            >
              <Plus size={14} /> Add
            </Button>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="primary" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CategoryRow({
  category,
  count,
  onRename,
  onRemove,
}: {
  category: ChatCategory;
  count: number;
  onRename: (name: string) => void;
  onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: category.id,
  });
  const [value, setValue] = useState(category.name);
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      data-dragging={isDragging || undefined}
      className="easel-chat-category-item group"
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`Move ${category.name}`}
        className="flex h-7 w-5 shrink-0 cursor-grab items-center justify-center rounded-[4px] text-[var(--text-quaternary)] outline-none group-hover:text-[var(--text-tertiary)] focus-visible:shadow-[var(--shadow-focus)] active:cursor-grabbing"
      >
        <GripVertical size={14} />
      </button>
      <input
        value={value}
        maxLength={CHAT_CATEGORY_NAME_MAX}
        aria-label={`Name of ${category.name}`}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => (value.trim() ? onRename(value) : setValue(category.name))}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setValue(category.name);
            e.currentTarget.blur();
          }
        }}
        className="easel-chat-category-name"
      />
      <span className="shrink-0 text-[12px] tabular-nums text-[var(--text-tertiary)]">
        {count} {count === 1 ? "channel" : "channels"}
      </span>
      <Tooltip label="Delete category">
        <button
          type="button"
          aria-label={`Delete ${category.name}`}
          onClick={onRemove}
          className="easel-hover flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--danger-text)]"
        >
          <Trash2 size={14} />
        </button>
      </Tooltip>
    </li>
  );
}
