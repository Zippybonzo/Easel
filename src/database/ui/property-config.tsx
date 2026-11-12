"use client";

import { cn } from "@/lib/cn";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Chip, Dot } from "@/ui/chip";
import { ColorGrid } from "@/ui/color-picker";
import { GripVertical, MoreHorizontal, Plus, Trash2 } from "@/ui/icons";
import { Input, Select, Switch } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Skeleton } from "@/ui/skeleton";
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
import { useState } from "react";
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

export function PropertyConfigEditor({
  property,
  store,
}: {
  property: PropertyDTO;
  store: DatabaseStore;
}) {
  const config = property.config ?? {};
  const body = <PropertyTypeConfig property={property} store={store} />;

  if (!MULTILINE_TYPES.includes(property.type as (typeof MULTILINE_TYPES)[number])) return body;

  return (
    <div className="flex w-[240px] flex-col">
      {body}
      <label className="flex items-center justify-between gap-2 border-t border-[var(--border)] p-2 text-[13px]">
        <span>
          Show as multiple lines
          <span className="block text-[11px] text-[var(--text-tertiary)]">
            In the side peek and full page
          </span>
        </span>
        <Switch
          checked={config.multiline === true}
          onCheckedChange={async (multiline) => {
            await apiPatch(`/api/properties/${property.id}`, { config: { multiline } });
            store.refresh();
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
  const { database, refresh } = store;
  const config = property.config ?? {};

  const patch = async (next: Record<string, unknown>) => {
    await apiPatch(`/api/properties/${property.id}`, { config: next });
    refresh();
  };

  if (property.type === "number")
    return (
      <div className="flex w-[240px] flex-col gap-2 p-2">
        <Select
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
        <Select
          value={config.showAs ?? "number"}
          onValueChange={(showAs) => patch({ showAs })}
          options={[
            { value: "number", label: "Show as number" },
            { value: "bar", label: "Show as bar" },
            { value: "ring", label: "Show as ring" },
          ]}
        />
        <Select
          value={config.precision == null ? "auto" : String(config.precision)}
          onValueChange={(v) => patch({ precision: v === "auto" ? null : Number(v) })}
          options={[
            { value: "auto", label: "Automatic precision" },
            ...[0, 1, 2, 3, 4].map((n) => ({
              value: String(n),
              label: n === 0 ? "No decimals" : `${n} decimal${n === 1 ? "" : "s"}`,
            })),
          ]}
        />
        {config.showAs !== "number" ? (
          <Input
            type="number"
            placeholder="Divide by"
            defaultValue={config.divideBy ?? 100}
            onBlur={(e) => patch({ divideBy: Number(e.target.value) })}
          />
        ) : null}
      </div>
    );

  if (["select", "multi_select", "status"].includes(property.type))
    return <OptionsEditor property={property} store={store} />;

  if (property.type === "date")
    return (
      <div className="flex w-[240px] flex-col gap-2 p-2">
        <Select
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
        <Select
          value={config.timeFormat ?? "default"}
          onValueChange={(timeFormat) => patch({ timeFormat })}
          options={[
            { value: "default", label: "Default time" },
            { value: "12", label: "12 hour" },
            { value: "24", label: "24 hour" },
          ]}
        />
      </div>
    );

  if (property.type === "person")
    return (
      <div className="flex w-[240px] flex-col gap-2 p-2">
        <Select
          value={config.limit ?? "multiple"}
          onValueChange={(limit) => patch({ limit })}
          options={[
            { value: "single", label: "Allow one person" },
            { value: "multiple", label: "Allow multiple people" },
          ]}
        />
        <label className="flex items-center justify-between text-[13px]">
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
        <Input
          placeholder="Prefix, e.g. TASK"
          defaultValue={config.prefix ?? ""}
          onBlur={(e) => patch({ prefix: e.target.value })}
        />
      </div>
    );

  if (property.type === "url")
    return (
      <div className="w-[240px] p-2">
        <label className="flex items-center justify-between text-[13px]">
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
      <Input
        placeholder="Description"
        defaultValue={property.description ?? ""}
        onBlur={async (e) => {
          await apiPatch(`/api/properties/${property.id}`, { description: e.target.value });
          refresh();
        }}
      />
    </div>
  );
}

function OptionsEditor({ property, store }: { property: PropertyDTO; store: DatabaseStore }) {
  const { refresh } = store;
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
    await apiPatch(`/api/properties/${property.id}/options/${optionId}`, body);
    refresh();
  };

  const saveGroups = async (next: StatusGroup[]) => {
    await apiPatch(`/api/properties/${property.id}`, { config: { statusGroups: next } });
    refresh();
  };

  const addOption = async (groupId: string, name: string) => {
    if (!name.trim()) return;
    await apiPost(`/api/properties/${property.id}/options`, {
      name: name.trim(),
      group: isStatus ? groupId : undefined,
    });
    refresh();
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
            onPatchOption={patchOption}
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
                    for (const option of optionsIn(group.id))
                      await apiPatch(`/api/properties/${property.id}/options/${option.id}`, {
                        group: fallback.id,
                      });
                    await saveGroups(groups.filter((g) => g.id !== group.id));
                  }
                : undefined
            }
            onDeleteOption={async (option) => {
              const usage = await apiGet<{ count: number }>(
                `/api/properties/${property.id}/options/${option.id}/usage`,
              );
              if (
                usage.count > 0 &&
                !confirm(`This option is used by ${usage.count} rows. Delete it?`)
              )
                return;
              await apiDelete(`/api/properties/${property.id}/options/${option.id}`);
              refresh();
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
          className="easel-hover mt-1 flex h-7 w-full items-center gap-1.5 rounded-[4px] px-1.5 text-[13px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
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
          <Plus size={13} /> New group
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
            placeholder="Add an option"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <Button size="sm" variant="subtle" type="submit" aria-label="Add option">
            <Plus size={14} />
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
  onPatchOption,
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
  onPatchOption: (optionId: string, body: Record<string, unknown>) => Promise<void>;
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
    <div ref={setNodeRef} className={cn("mb-2 rounded-[4px]", isOver && "bg-[var(--bg-hover)]")}>
      {showHeader ? (
        <div className="group/header flex h-6 items-center gap-1.5 px-1">
          <Dot color={group.color} />
          <input
            defaultValue={group.name}
            className="min-w-0 flex-1 bg-transparent text-[11px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)] outline-none"
            onBlur={(e) => {
              const value = e.target.value.trim();
              if (value && value !== group.name) onRename(value);
              else e.target.value = group.name;
            }}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
          <span className="shrink-0 text-[11px] text-[var(--text-quaternary)]">
            {options.length}
          </span>
          <Menu>
            <MenuTrigger asChild>
              <button
                type="button"
                className="easel-hover flex h-5 w-5 shrink-0 items-center justify-center rounded-[3px] text-[var(--text-quaternary)] opacity-0 hover:bg-[var(--bg-active)] group-hover/header:opacity-100"
                aria-label={`Options for ${group.name}`}
              >
                <MoreHorizontal size={13} />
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
        {options.map((option) => (
          <SortableOption
            key={option.id}
            option={option}
            property={property}
            onPatch={onPatchOption}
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
        <button
          type="button"
          className="easel-hover flex h-7 w-full items-center gap-1.5 rounded-[4px] px-1.5 text-[13px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
          onClick={() => setAdding(true)}
        >
          <Plus size={13} /> New option
        </button>
      )}
    </div>
  );
}

function SortableOption({
  option,
  property,
  onPatch,
  onDelete,
}: {
  option: SelectOptionDTO;
  property: PropertyDTO;
  onPatch: (optionId: string, body: Record<string, unknown>) => Promise<void>;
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
        "group flex items-center gap-1 rounded-[4px] px-1 py-0.5",
        isDragging && "opacity-40",
      )}
    >
      <button
        type="button"
        className="cursor-grab text-[var(--text-quaternary)] hover:text-[var(--text-secondary)] active:cursor-grabbing"
        aria-label={`Reorder ${option.name}`}
        {...attributes}
        {...listeners}
      >
        <GripVertical size={13} className="shrink-0" />
      </button>
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" className="min-w-0">
            <Chip color={option.color} variant={property.type === "status" ? "status" : "tag"}>
              {option.name}
            </Chip>
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-[220px] p-2">
          <Input
            defaultValue={option.name}
            onBlur={(e) => {
              const value = e.target.value.trim();
              if (value && value !== option.name) void onPatch(option.id, { name: value });
            }}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
          <div className="mt-2">
            <ColorGrid
              value={option.color}
              onSelect={(color) => void onPatch(option.id, { color })}
            />
          </div>
        </PopoverContent>
      </Popover>
      <button
        type="button"
        className="easel-hover ml-auto shrink-0 rounded-[3px] p-0.5 text-[var(--text-quaternary)] opacity-0 hover:bg-[var(--bg-hover)] hover:text-[var(--danger)] group-hover:opacity-100"
        aria-label={`Delete ${option.name}`}
        onClick={onDelete}
      >
        <Trash2 size={13} />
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
  const [databases, setDatabases] = useState<{ id: string; title: string }[]>([]);
  const config = property.config ?? {};

  return (
    <div className="flex w-[260px] flex-col gap-2 p-2">
      <Select
        value={config.targetDatabaseId ?? ""}
        onValueChange={(targetDatabaseId) => onPatch({ targetDatabaseId })}
        placeholder="Choose a database"
        options={databases.map((d) => ({ value: d.id, label: d.title || "Untitled" }))}
      />
      <Button
        size="sm"
        variant="subtle"
        onClick={async () => {
          const res = await apiGet<{ databases: { id: string; title: string }[] }>(
            "/api/databases",
          );
          setDatabases(res.databases);
        }}
      >
        Load databases
      </Button>
      <label className="flex items-center justify-between text-[13px]">
        Show on the related database
        <Switch checked={!!config.twoWay} onCheckedChange={(v) => onPatch({ twoWay: v })} />
      </label>
      <Select
        value={config.limit ?? "multiple"}
        onValueChange={(limit) => onPatch({ limit })}
        options={[
          { value: "single", label: "Allow one page" },
          { value: "multiple", label: "Allow multiple pages" },
        ]}
      />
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

  return (
    <div className="flex w-[260px] flex-col gap-2 p-2">
      <Select
        value={config.relationPropertyId ?? ""}
        onValueChange={async (relationPropertyId) => {
          await onPatch({ relationPropertyId });
          const relation = relations.find((r) => r.id === relationPropertyId);
          if (relation?.config?.targetDatabaseId) {
            const res = await apiGet<{ properties: PropertyDTO[] }>(
              `/api/databases/${relation.config.targetDatabaseId}/properties`,
            );
            setTargetProps(res.properties);
          }
        }}
        placeholder="Relation"
        options={relations.map((r) => ({ value: r.id, label: r.name }))}
      />
      <Select
        value={config.targetPropertyId ?? ""}
        onValueChange={(targetPropertyId) => onPatch({ targetPropertyId })}
        placeholder="Property"
        options={targetProps.map((p) => ({ value: p.id, label: p.name }))}
      />
      <Select
        value={config.function ?? "count_all"}
        onValueChange={(fn) => onPatch({ function: fn })}
        options={rollupFunctions.map((fn) => ({
          value: fn,
          label:
            (aggregationLabels as Record<string, string>)[fn] ??
            fn.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()),
        }))}
      />
    </div>
  );
}
