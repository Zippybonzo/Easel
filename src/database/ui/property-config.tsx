"use client";

import { cn } from "@/lib/cn";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { Button, iconButtonSmClass } from "@/ui/button";
import { Chip, Dot } from "@/ui/chip";
import { ColorGrid } from "@/ui/color-picker";
import { useConfirm } from "@/ui/confirm";
import { ArrowDown, ArrowUp, GripVertical, MoreHorizontal, Plus, Trash2 } from "@/ui/icons";
import { Input, Select, Switch } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import {
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import dynamic from "next/dynamic";
import { type ReactNode, useEffect, useState } from "react";
import { rollupFunctions } from "../properties/rollup";
import type { DatabaseStore } from "../store";
import { aggregationLabels, statusGroupsOf } from "../types";
import type { PropertyDTO, SelectOptionDTO, StatusGroup } from "../types";

const FormulaEditor = dynamic(() => import("./formula-editor").then((m) => m.FormulaEditor), {
  ssr: false,
  loading: () => (
    <div className="w-[420px] p-2">
      <Skeleton className="h-[80px] w-full" />
    </div>
  ),
});

const MULTILINE_TYPES = ["title", "text", "url", "email", "phone", "formula", "rollup"] as const;

// Selects stacked in a settings form read as fields, so they take the Input's surface.
const fieldSelectClass =
  "h-8 w-full justify-between overflow-hidden bg-[var(--bg-input)] shadow-[inset_0_0_0_1px_var(--border)]";

const switchRowClass = "flex min-h-[30px] items-center justify-between gap-3 text-[14px]";

const addRowClass =
  "easel-hover flex h-7 w-full items-center gap-1.5 rounded-[8px] px-1.5 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]";

/** A label over its control; a real <label>, so the select or field inside is named by it. */
function ConfigField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="px-0.5 text-[12px] font-medium text-[var(--text-secondary)]">{label}</span>
      {children}
    </label>
  );
}

function useSaveError() {
  const { toast } = useToast();
  return (e: unknown) =>
    toast((e as Error).message || "Could not save the property", { tone: "error" });
}

export function PropertyConfigEditor({
  property,
  store,
}: {
  property: PropertyDTO;
  store: DatabaseStore;
}) {
  const config = property.config ?? {};
  const saveError = useSaveError();
  const body = <PropertyTypeConfig property={property} store={store} />;

  if (!MULTILINE_TYPES.includes(property.type as (typeof MULTILINE_TYPES)[number])) return body;

  return (
    <div className="flex w-[240px] flex-col">
      {body}
      <label className="flex items-center justify-between gap-3 border-t border-[var(--border)] p-2 text-[14px]">
        <span className="min-w-0">
          Show as multiple lines
          <span className="block text-[12px] leading-[16px] text-[var(--text-secondary)]">
            In the side peek and full page
          </span>
        </span>
        <Switch
          checked={config.multiline === true}
          onCheckedChange={async (multiline) => {
            try {
              await apiPatch(`/api/properties/${property.id}`, { config: { multiline } });
              store.refresh();
            } catch (e) {
              saveError(e);
            }
          }}
        />
      </label>
    </div>
  );
}

function PropertyTypeConfig({
  property,
  store,
}: {
  property: PropertyDTO;
  store: DatabaseStore;
}) {
  const { refresh } = store;
  const config = property.config ?? {};
  const saveError = useSaveError();

  const patch = async (next: Record<string, unknown>) => {
    try {
      await apiPatch(`/api/properties/${property.id}`, { config: next });
      refresh();
    } catch (e) {
      saveError(e);
    }
  };

  if (property.type === "number")
    return (
      <div className="flex w-[240px] flex-col gap-2 p-2">
        <ConfigField label="Number format">
          <Select
            className={fieldSelectClass}
            value={config.format ?? "number"}
            onValueChange={(format) => patch({ format })}
            options={[
              { value: "number", label: "Number" },
              { value: "number_with_commas", label: "Number with commas" },
              { value: "percent", label: "Percent" },
              { value: "currency_gbp", label: "Pound (GBP)" },
              { value: "currency_usd", label: "Dollar (USD)" },
              { value: "currency_eur", label: "Euro (EUR)" },
              { value: "currency_jpy", label: "Yen (JPY)" },
              { value: "ratio", label: "Ratio" },
            ]}
          />
        </ConfigField>
        <ConfigField label="Show as">
          <Select
            className={fieldSelectClass}
            value={config.showAs ?? "number"}
            onValueChange={(showAs) => patch({ showAs })}
            options={[
              { value: "number", label: "Number" },
              { value: "bar", label: "Bar" },
              { value: "ring", label: "Ring" },
            ]}
          />
        </ConfigField>
        <ConfigField label="Decimal places">
          <Select
            className={fieldSelectClass}
            value={config.precision == null ? "auto" : String(config.precision)}
            onValueChange={(v) => patch({ precision: v === "auto" ? null : Number(v) })}
            options={[
              { value: "auto", label: "Automatic" },
              ...[0, 1, 2, 3, 4].map((n) => ({
                value: String(n),
                label: n === 0 ? "No decimals" : `${n} decimal${n === 1 ? "" : "s"}`,
              })),
            ]}
          />
        </ConfigField>
        {(config.showAs ?? "number") !== "number" ? (
          <ConfigField label="Divide by">
            <Input
              type="number"
              aria-label="Divide by"
              placeholder="100"
              defaultValue={config.divideBy ?? 100}
              onBlur={(e) => patch({ divideBy: Number(e.target.value) })}
            />
          </ConfigField>
        ) : null}
      </div>
    );

  if (["select", "multi_select", "status"].includes(property.type))
    return <OptionsEditor property={property} store={store} />;

  if (property.type === "date")
    return (
      <div className="flex w-[240px] flex-col gap-2 p-2">
        <ConfigField label="Date format">
          <Select
            className={fieldSelectClass}
            value={config.dateFormat ?? "default"}
            onValueChange={(dateFormat) => patch({ dateFormat })}
            options={[
              { value: "default", label: "Default" },
              { value: "full", label: "Full date" },
              { value: "relative", label: "Relative" },
              { value: "month_day_year", label: "Month/Day/Year" },
              { value: "day_month_year", label: "Day/Month/Year" },
              { value: "year_month_day", label: "Year/Month/Day" },
            ]}
          />
        </ConfigField>
        <ConfigField label="Time format">
          <Select
            className={fieldSelectClass}
            value={config.timeFormat ?? "default"}
            onValueChange={(timeFormat) => patch({ timeFormat })}
            options={[
              { value: "default", label: "Default" },
              { value: "12", label: "12 hour" },
              { value: "24", label: "24 hour" },
            ]}
          />
        </ConfigField>
      </div>
    );

  if (property.type === "person")
    return (
      <div className="flex w-[240px] flex-col gap-2 p-2">
        <ConfigField label="Limit">
          <Select
            className={fieldSelectClass}
            value={config.limit ?? "multiple"}
            onValueChange={(limit) => patch({ limit })}
            options={[
              { value: "single", label: "One person" },
              { value: "multiple", label: "No limit" },
            ]}
          />
        </ConfigField>
        <label className={switchRowClass}>
          Notify when assigned
          <Switch
            checked={config.notifyOnAssign !== false}
            onCheckedChange={(v) => patch({ notifyOnAssign: v })}
          />
        </label>
      </div>
    );

  if (property.type === "relation")
    return <RelationConfig property={property} store={store} onPatch={patch} />;

  if (property.type === "rollup")
    return <RollupConfig property={property} store={store} onPatch={patch} />;

  if (property.type === "formula") return <FormulaEditor property={property} store={store} />;

  if (property.type === "unique_id")
    return (
      <div className="w-[240px] p-2">
        <ConfigField label="Prefix">
          <Input
            aria-label="Prefix"
            placeholder="TASK"
            defaultValue={config.prefix ?? ""}
            onBlur={(e) => patch({ prefix: e.target.value })}
          />
        </ConfigField>
      </div>
    );

  if (property.type === "url")
    return (
      <div className="w-[240px] p-2">
        <label className={switchRowClass}>
          Show full URL
          <Switch
            checked={config.showFullUrl !== false}
            onCheckedChange={(v) => patch({ showFullUrl: v })}
          />
        </label>
      </div>
    );

  return (
    <div className="w-[240px] p-2">
      <ConfigField label="Description">
        <Input
          aria-label="Description"
          placeholder="What this property is for"
          defaultValue={property.description ?? ""}
          onBlur={async (e) => {
            if (e.target.value === (property.description ?? "")) return;
            try {
              await apiPatch(`/api/properties/${property.id}`, { description: e.target.value });
              refresh();
            } catch (error) {
              saveError(error);
            }
          }}
        />
      </ConfigField>
    </div>
  );
}

function OptionsEditor({ property, store }: { property: PropertyDTO; store: DatabaseStore }) {
  const { refresh } = store;
  const confirm = useConfirm();
  const saveError = useSaveError();
  const [newName, setNewName] = useState("");
  const [dragging, setDragging] = useState<SelectOptionDTO | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const options = property.options ?? [];
  const isStatus = property.type === "status";
  const groups = isStatus
    ? statusGroupsOf(property.config)
    : [{ id: "all", name: "Options", color: "default" }];

  const optionsIn = (groupId: string) =>
    options
      .filter((o) => (isStatus ? (o.group ?? groups[0]!.id) === groupId : true))
      .sort((a, b) => a.sortIndex - b.sortIndex);

  const patchOption = async (optionId: string, body: Record<string, unknown>) => {
    try {
      await apiPatch(`/api/properties/${property.id}/options/${optionId}`, body);
      refresh();
    } catch (e) {
      saveError(e);
    }
  };

  const saveGroups = async (next: StatusGroup[]) => {
    try {
      await apiPatch(`/api/properties/${property.id}`, { config: { statusGroups: next } });
      refresh();
    } catch (e) {
      saveError(e);
    }
  };

  const addOption = async (groupId: string, name: string) => {
    if (!name.trim()) return;
    try {
      await apiPost(`/api/properties/${property.id}/options`, {
        name: name.trim(),
        group: isStatus ? groupId : undefined,
      });
      refresh();
    } catch (e) {
      saveError(e);
    }
  };

  // The alternative to dragging an option: one place up or down, or (status) another group.
  const moveOption = (option: SelectOptionDTO, by: -1 | 1) => {
    const list = optionsIn(isStatus ? (option.group ?? groups[0]!.id) : groups[0]!.id);
    const from = list.findIndex((o) => o.id === option.id);
    const to = from + by;
    if (from < 0 || to < 0 || to >= list.length) return;
    const siblings = list.filter((o) => o.id !== option.id);
    const before = siblings[to - 1]?.sortIndex;
    const after = siblings[to]?.sortIndex;
    const sortIndex =
      before === undefined
        ? (after ?? 0) - 1024
        : after === undefined
          ? before + 1024
          : (before + after) / 2;
    void patchOption(option.id, { sortIndex });
  };

  const regroupOption = (option: SelectOptionDTO, groupId: string) => {
    const list = optionsIn(groupId);
    const last = list[list.length - 1]?.sortIndex ?? 0;
    void patchOption(option.id, { group: groupId, sortIndex: last + 1024 });
  };

  const onDragEnd = async (event: DragEndEvent) => {
    setDragging(null);
    const activeId = String(event.active.id);
    const overId = event.over?.id ? String(event.over.id) : null;
    if (!overId || activeId === overId) return;

    const targetGroup = overId.startsWith("group:")
      ? overId.slice(6)
      : (options.find((o) => o.id === overId)?.group ?? groups[0]!.id);
    const siblings = optionsIn(targetGroup).filter((o) => o.id !== activeId);
    const overIndex = siblings.findIndex((o) => o.id === overId);
    const insertAt = overIndex < 0 ? siblings.length : overIndex;
    const before = siblings[insertAt - 1]?.sortIndex ?? 0;
    const after = siblings[insertAt]?.sortIndex ?? before + 2048;

    await patchOption(activeId, {
      sortIndex: (before + after) / 2,
      ...(isStatus ? { group: targetGroup } : {}),
    });
  };

  return (
    <div className="w-[300px] p-2">
      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={(e: DragStartEvent) =>
          setDragging(options.find((o) => o.id === String(e.active.id)) ?? null)
        }
        onDragCancel={() => setDragging(null)}
        onDragEnd={onDragEnd}
      >
        {groups.map((group, groupIndex) => (
          <OptionGroup
            key={group.id}
            group={group}
            showHeader={isStatus}
            options={optionsIn(group.id)}
            property={property}
            groups={isStatus ? groups : undefined}
            onPatchOption={patchOption}
            onMoveOption={moveOption}
            onRegroupOption={regroupOption}
            onAdd={(name) => addOption(group.id, name)}
            onRename={(name) =>
              saveGroups(groups.map((g) => (g.id === group.id ? { ...g, name } : g)))
            }
            onRecolor={(color) =>
              saveGroups(groups.map((g) => (g.id === group.id ? { ...g, color } : g)))
            }
            onDelete={
              groups.length > 1
                ? async () => {
                    const fallback = groups[groupIndex === 0 ? 1 : 0]!;
                    try {
                      for (const option of optionsIn(group.id))
                        await apiPatch(`/api/properties/${property.id}/options/${option.id}`, {
                          group: fallback.id,
                        });
                    } catch (e) {
                      saveError(e);
                      refresh();
                      return;
                    }
                    await saveGroups(groups.filter((g) => g.id !== group.id));
                  }
                : undefined
            }
            onDeleteOption={async (option) => {
              try {
                const usage = await apiGet<{ count: number }>(
                  `/api/properties/${property.id}/options/${option.id}/usage`,
                );
                if (
                  usage.count > 0 &&
                  !(await confirm({
                    title: `Delete the option “${option.name}”?`,
                    description: `It is used by ${usage.count} ${usage.count === 1 ? "row" : "rows"}, which will lose this value.`,
                    confirmLabel: "Delete option",
                  }))
                )
                  return;
                await apiDelete(`/api/properties/${property.id}/options/${option.id}`);
                refresh();
              } catch (e) {
                saveError(e);
              }
            }}
          />
        ))}
        <DragOverlay>
          {dragging ? (
            <Chip color={dragging.color} variant={isStatus ? "status" : "tag"}>
              {dragging.name}
            </Chip>
          ) : null}
        </DragOverlay>
      </DndContext>

      {isStatus ? (
        <button
          type="button"
          className={cn(addRowClass, "mt-1")}
          onClick={() =>
            saveGroups([
              ...groups,
              {
                id: `g_${Math.random().toString(36).slice(2, 9)}`,
                name: "New group",
                color: "gray",
              },
            ])
          }
        >
          <Plus size={14} /> New group
        </button>
      ) : (
        <form
          className="mt-1 flex gap-1"
          onSubmit={async (e) => {
            e.preventDefault();
            await addOption(groups[0]!.id, newName);
            setNewName("");
          }}
        >
          <Input
            aria-label="New option name"
            placeholder="Add an option"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <Button
            size="icon"
            variant="subtle"
            type="submit"
            className="h-8 w-8"
            aria-label="Add option"
            disabled={!newName.trim()}
          >
            <Plus size={16} />
          </Button>
        </form>
      )}
    </div>
  );
}

function OptionGroup({
  group,
  showHeader,
  options,
  property,
  groups,
  onPatchOption,
  onMoveOption,
  onRegroupOption,
  onAdd,
  onRename,
  onRecolor,
  onDelete,
  onDeleteOption,
}: {
  group: StatusGroup;
  showHeader: boolean;
  options: SelectOptionDTO[];
  property: PropertyDTO;
  groups?: StatusGroup[];
  onPatchOption: (optionId: string, body: Record<string, unknown>) => Promise<void>;
  onMoveOption: (option: SelectOptionDTO, by: -1 | 1) => void;
  onRegroupOption: (option: SelectOptionDTO, groupId: string) => void;
  onAdd: (name: string) => void;
  onRename: (name: string) => void;
  onRecolor: (color: string) => void;
  onDelete?: () => void;
  onDeleteOption: (option: SelectOptionDTO) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const { setNodeRef, isOver } = useDroppable({ id: `group:${group.id}` });

  return (
    <div ref={setNodeRef} className={cn("mb-2 rounded-[8px]", isOver && "bg-[var(--bg-hover)]")}>
      {showHeader ? (
        <div className="group/header flex h-7 items-center gap-1.5 pl-1.5">
          <Dot color={group.color} />
          <input
            data-bare
            aria-label="Group name"
            defaultValue={group.name}
            className="h-6 min-w-0 flex-1 rounded-[4px] bg-transparent px-1 text-[12px] font-medium text-[var(--text-secondary)] outline-none focus:bg-[var(--bg-input)] focus:shadow-[var(--shadow-focus)]"
            onBlur={(e) => {
              const value = e.target.value.trim();
              if (value && value !== group.name) onRename(value);
              else e.target.value = group.name;
            }}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
          <span className="shrink-0 text-[12px] tabular-nums text-[var(--text-secondary)]">
            {options.length}
          </span>
          <Menu>
            <MenuTrigger asChild>
              <button
                type="button"
                className={cn(
                  iconButtonSmClass,
                  "text-[var(--text-tertiary)] opacity-0 focus-visible:opacity-100 group-hover/header:opacity-100 group-focus-within/header:opacity-100 data-[state=open]:bg-[var(--bg-active)] data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100",
                )}
                aria-label={`Options for ${group.name}`}
              >
                <MoreHorizontal size={14} />
              </button>
            </MenuTrigger>
            <MenuContent className="w-[200px]">
              <MenuLabel>Group colour</MenuLabel>
              <div className="px-1 pb-1">
                <ColorGrid value={group.color} onSelect={onRecolor} />
              </div>
              {onDelete ? (
                <>
                  <MenuSeparator />
                  <MenuItem icon={<Trash2 size={15} />} destructive onSelect={onDelete}>
                    Delete group
                  </MenuItem>
                </>
              ) : null}
            </MenuContent>
          </Menu>
        </div>
      ) : null}

      <SortableContext items={options.map((o) => o.id)} strategy={verticalListSortingStrategy}>
        {options.map((option, index) => (
          <SortableOption
            key={option.id}
            option={option}
            property={property}
            groupId={group.id}
            groups={groups}
            first={index === 0}
            last={index === options.length - 1}
            onPatch={onPatchOption}
            onMove={(by) => onMoveOption(option, by)}
            onRegroup={(groupId) => onRegroupOption(option, groupId)}
            onDelete={() => onDeleteOption(option)}
          />
        ))}
      </SortableContext>

      {adding ? (
        <form
          className="px-1 py-0.5"
          onSubmit={(e) => {
            e.preventDefault();
            onAdd(draft);
            setDraft("");
            setAdding(false);
          }}
        >
          <Input
            autoFocus
            aria-label="New option name"
            placeholder="Option name"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              if (draft.trim()) onAdd(draft);
              setDraft("");
              setAdding(false);
            }}
          />
        </form>
      ) : (
        <button type="button" className={addRowClass} onClick={() => setAdding(true)}>
          <Plus size={14} /> New option
        </button>
      )}
    </div>
  );
}

function SortableOption({
  option,
  property,
  groupId,
  groups,
  first,
  last,
  onPatch,
  onMove,
  onRegroup,
  onDelete,
}: {
  option: SelectOptionDTO;
  property: PropertyDTO;
  groupId: string;
  groups?: StatusGroup[];
  first: boolean;
  last: boolean;
  onPatch: (optionId: string, body: Record<string, unknown>) => Promise<void>;
  onMove: (by: -1 | 1) => void;
  onRegroup: (groupId: string) => void;
  onDelete: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: option.id,
  });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "group flex min-h-7 items-center gap-1 rounded-[8px] px-1",
        isDragging && "opacity-40",
      )}
    >
      <button
        type="button"
        className="easel-hover flex h-6 w-4 shrink-0 cursor-grab items-center justify-center rounded-[4px] text-[var(--text-quaternary)] hover:text-[var(--text-secondary)] active:cursor-grabbing"
        aria-label={`Reorder ${option.name}`}
        {...attributes}
        {...listeners}
      >
        <GripVertical size={14} />
      </button>
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="flex min-w-0 rounded-[4px]"
            aria-label={`Edit ${option.name}`}
          >
            <Chip color={option.color} variant={property.type === "status" ? "status" : "tag"}>
              {option.name}
            </Chip>
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-[220px] p-2">
          <Input
            aria-label="Option name"
            defaultValue={option.name}
            onBlur={(e) => {
              const value = e.target.value.trim();
              if (value && value !== option.name) void onPatch(option.id, { name: value });
            }}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
          {groups && groups.length > 1 ? (
            <div className="mt-2">
              <ConfigField label="Group">
                <Select
                  className={fieldSelectClass}
                  value={groupId}
                  onValueChange={onRegroup}
                  options={groups.map((g) => ({ value: g.id, label: g.name }))}
                />
              </ConfigField>
            </div>
          ) : null}
          <div className="mt-2">
            <ColorGrid
              value={option.color}
              onSelect={(color) => void onPatch(option.id, { color })}
            />
          </div>
          {first && last ? null : (
            <div className="mt-1 flex gap-1 border-t border-[var(--border)] pt-2">
              <Button
                size="sm"
                variant="subtle"
                className="flex-1"
                disabled={first}
                onClick={() => onMove(-1)}
              >
                <ArrowUp size={14} /> Move up
              </Button>
              <Button
                size="sm"
                variant="subtle"
                className="flex-1"
                disabled={last}
                onClick={() => onMove(1)}
              >
                <ArrowDown size={14} /> Move down
              </Button>
            </div>
          )}
        </PopoverContent>
      </Popover>
      <button
        type="button"
        className={cn(
          iconButtonSmClass,
          "easel-hover-reveal ml-auto text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--danger)]",
        )}
        aria-label={`Delete ${option.name}`}
        onClick={onDelete}
      >
        <Trash2 size={14} />
      </button>
    </div>
  );
}

function RelationConfig({
  property,
  store,
  onPatch,
}: {
  property: PropertyDTO;
  store: DatabaseStore;
  onPatch: (next: Record<string, unknown>) => Promise<void>;
}) {
  const [databases, setDatabases] = useState<{ id: string; title: string }[] | null>(null);
  const config = property.config ?? {};

  useEffect(() => {
    let live = true;
    apiGet<{ databases: { id: string; title: string }[] }>("/api/databases").then(
      (res) => live && setDatabases(res.databases),
      () => live && setDatabases([]),
    );
    return () => {
      live = false;
    };
  }, []);

  return (
    <div className="flex w-[260px] flex-col gap-2 p-2">
      <ConfigField label="Related database">
        <Select
          className={fieldSelectClass}
          value={config.targetDatabaseId ?? ""}
          onValueChange={(targetDatabaseId) => onPatch({ targetDatabaseId })}
          placeholder={databases ? "Choose a database" : "Loading…"}
          disabled={!databases}
          options={(databases ?? []).map((d) => ({ value: d.id, label: d.title || "Untitled" }))}
        />
      </ConfigField>
      <ConfigField label="Limit">
        <Select
          className={fieldSelectClass}
          value={config.limit ?? "multiple"}
          onValueChange={(limit) => onPatch({ limit })}
          options={[
            { value: "single", label: "One page" },
            { value: "multiple", label: "No limit" },
          ]}
        />
      </ConfigField>
      <label className={switchRowClass}>
        Show on the related database
        <Switch checked={!!config.twoWay} onCheckedChange={(v) => onPatch({ twoWay: v })} />
      </label>
    </div>
  );
}

function RollupConfig({
  property,
  store,
  onPatch,
}: {
  property: PropertyDTO;
  store: DatabaseStore;
  onPatch: (next: Record<string, unknown>) => Promise<void>;
}) {
  const { database } = store;
  const [targetProps, setTargetProps] = useState<PropertyDTO[]>([]);
  const config = property.config ?? {};
  const relations = database?.properties.filter((p) => p.type === "relation") ?? [];
  const targetDatabaseId: string | undefined = relations.find(
    (r) => r.id === config.relationPropertyId,
  )?.config?.targetDatabaseId;

  // The saved property can only be named once the related database's properties are loaded.
  useEffect(() => {
    if (!targetDatabaseId) {
      setTargetProps([]);
      return;
    }
    let live = true;
    apiGet<{ properties: PropertyDTO[] }>(`/api/databases/${targetDatabaseId}/properties`).then(
      (res) => live && setTargetProps(res.properties),
      () => live && setTargetProps([]),
    );
    return () => {
      live = false;
    };
  }, [targetDatabaseId]);

  if (!relations.length)
    return (
      <p className="w-[260px] p-2 text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
        A rollup summarises pages linked through a relation. Add a relation property first.
      </p>
    );

  return (
    <div className="flex w-[260px] flex-col gap-2 p-2">
      <ConfigField label="Relation">
        <Select
          className={fieldSelectClass}
          value={config.relationPropertyId ?? ""}
          onValueChange={(relationPropertyId) => onPatch({ relationPropertyId })}
          placeholder="Choose a relation"
          options={relations.map((r) => ({ value: r.id, label: r.name }))}
        />
      </ConfigField>
      <ConfigField label="Property">
        <Select
          className={fieldSelectClass}
          value={config.targetPropertyId ?? ""}
          onValueChange={(targetPropertyId) => onPatch({ targetPropertyId })}
          placeholder="Choose a property"
          disabled={!targetProps.length}
          options={targetProps.map((p) => ({ value: p.id, label: p.name }))}
        />
      </ConfigField>
      <ConfigField label="Calculate">
        <Select
          className={fieldSelectClass}
          value={config.function ?? "count_all"}
          onValueChange={(fn) => onPatch({ function: fn })}
          options={rollupFunctions.map((fn) => ({
            value: fn,
            label:
              (aggregationLabels as Record<string, string>)[fn] ??
              fn.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()),
          }))}
        />
      </ConfigField>
    </div>
  );
}
