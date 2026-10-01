"use client";

import { cn } from "@/lib/cn";
import { apiDelete, apiGet, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { CalendarFeedDialog } from "@/ui/calendar/feed-dialog";
import { Chip } from "@/ui/chip";
import { Icon } from "@/ui/icon";
import { Input, Select, Switch } from "@/ui/inputs";
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import {
  ArrowDownUp,
  CalendarPlus,
  ChevronDown,
  Copy,
  Filter,
  Layers,
  Link2,
  ListFilter,
  Maximize2,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Settings2,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { propertyType } from "../properties/registry";
import { filterOperatorLabels, unaryOperators } from "../properties/registry.types";
import type { DatabaseStore } from "../store";
import { AutomationsButton } from "./automations";
import { useDatabase } from "./context";
import { FilterEditor } from "./filter-editor";
import { GroupEditor } from "./group-editor";
import { layoutIcons, layoutLabels } from "./layout-meta";
import { PropertiesMenu } from "./properties-menu";
import { SortEditor } from "./sort-editor";

const toolbarIconClass =
  "easel-hover flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]";

export function DatabaseToolbar({
  store,
  inline,
  linked,
  onCreateView,
  onOpenFullPage,
}: {
  store: DatabaseStore;
  inline?: boolean;
  linked?: boolean;
  onCreateView: (layout: string) => void;
  onOpenFullPage?: () => void;
}) {
  const { database, view, setViewId, updateView, createRow, refresh } = store;
  const { readOnly } = useDatabase();
  const { toast } = useToast();
  const [searchOpen, setSearchOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [subscribeOpen, setSubscribeOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);

  useEffect(() => {
    const open = (e: Event) => {
      if ((e as CustomEvent<{ viewId?: string }>).detail?.viewId === view?.id) setFilterOpen(true);
    };
    window.addEventListener("easel:open-filter", open);
    return () => window.removeEventListener("easel:open-filter", open);
  }, [view?.id]);

  if (!database || !view) return null;

  const filterCount = countFilters(view.filter);
  const sortCount = view.sorts.length;

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2 border-b border-[var(--border)]">
        <div className="easel-scroll easel-touch-scroll flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto pb-1">
          {database.views.map((v) => (
            <div key={v.id} className="group/tab relative flex shrink-0 items-center">
              {renaming === v.id ? (
                <input
                  autoFocus
                  data-bare
                  defaultValue={v.name}
                  className="h-7 w-24 rounded-[4px] bg-[var(--bg-hover)] px-1.5 text-[14px] outline-none"
                  onBlur={(e) => {
                    setRenaming(null);
                    if (e.target.value.trim())
                      updateView({ id: v.id, name: e.target.value.trim() } as any);
                  }}
                  onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                />
              ) : (
                <button
                  type="button"
                  className={cn(
                    "easel-hover flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] px-2 text-[14px] font-medium",
                    v.id === view.id
                      ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                      : "text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]",
                  )}
                  onClick={() => (v.id === view.id ? setRenaming(v.id) : setViewId(v.id))}
                >
                  <Icon name={layoutIcons[v.layout]} size={15} />
                  {v.name}
                </button>
              )}
            </div>
          ))}
          <Menu>
            <MenuTrigger asChild>
              <button type="button" className={toolbarIconClass} aria-label="Add a view">
                <Plus size={16} />
              </button>
            </MenuTrigger>
            <MenuContent>
              <MenuLabel>New view</MenuLabel>
              {Object.entries(layoutLabels).map(([layout, label]) => (
                <MenuItem
                  key={layout}
                  icon={<Icon name={layoutIcons[layout as keyof typeof layoutIcons]} size={15} />}
                  onSelect={() => onCreateView(layout)}
                >
                  {label}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        </div>

        <div className="flex shrink-0 items-center gap-0.5 pb-1">
          <Popover open={filterOpen} onOpenChange={setFilterOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="Filter"
                className={cn(
                  toolbarIconClass,
                  filterCount && "w-auto gap-1 px-1.5 text-[var(--accent)]",
                )}
              >
                <Filter size={16} />
                {filterCount ? <span className="text-[13px]">{filterCount}</span> : null}
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-[420px] p-0">
              <FilterEditor store={store} />
            </PopoverContent>
          </Popover>

          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="Sort"
                className={cn(
                  toolbarIconClass,
                  sortCount && "w-auto gap-1 px-1.5 text-[var(--accent)]",
                )}
              >
                <ArrowDownUp size={16} />
                {sortCount ? <span className="text-[13px]">{sortCount}</span> : null}
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-[360px] p-0">
              <SortEditor store={store} />
            </PopoverContent>
          </Popover>

          {readOnly ? null : <AutomationsButton databaseId={database.pageId} />}

          {searchOpen ? (
            <span className="flex items-center gap-1">
              <Input
                autoFocus
                data-bare
                placeholder="Search in database…"
                className="h-7 w-40"
                onChange={(e) => store.setLocalState((s) => ({ ...s, search: e.target.value }))}
                onBlur={(e) => !e.target.value && setSearchOpen(false)}
              />
              <button
                type="button"
                onClick={() => {
                  store.setLocalState((s) => ({ ...s, search: "" }));
                  setSearchOpen(false);
                }}
                aria-label="Close search"
              >
                <X size={14} className="text-[var(--text-tertiary)]" />
              </button>
            </span>
          ) : (
            <button
              type="button"
              className={toolbarIconClass}
              onClick={() => setSearchOpen(true)}
              aria-label="Search"
            >
              <Search size={16} />
            </button>
          )}

          {inline && onOpenFullPage ? (
            <button
              type="button"
              className={toolbarIconClass}
              onClick={onOpenFullPage}
              aria-label="Open as full page"
            >
              <Maximize2 size={16} />
            </button>
          ) : null}

          <Menu>
            <MenuTrigger asChild>
              <button type="button" className={toolbarIconClass} aria-label="View options">
                <MoreHorizontal size={16} />
              </button>
            </MenuTrigger>
            <MenuContent align="end" className="w-[260px]">
              <MenuLabel>Layout</MenuLabel>
              {Object.entries(layoutLabels).map(([layout, label]) => (
                <MenuItem
                  key={layout}
                  icon={<Icon name={layoutIcons[layout as keyof typeof layoutIcons]} size={15} />}
                  onSelect={() => updateView({ layout: layout as any })}
                >
                  {label}
                  {view.layout === layout ? " ✓" : ""}
                </MenuItem>
              ))}
              <MenuSeparator />
              <MenuSub>
                <MenuSubTrigger icon={<Settings2 size={15} />}>Properties</MenuSubTrigger>
                <MenuSubContent>
                  <PropertiesMenu store={store} />
                </MenuSubContent>
              </MenuSub>
              <MenuSub>
                <MenuSubTrigger icon={<Layers size={15} />}>Group</MenuSubTrigger>
                <MenuSubContent>
                  <GroupEditor store={store} field="group" />
                </MenuSubContent>
              </MenuSub>
              <MenuSub>
                <MenuSubTrigger icon={<Layers size={15} />}>Sub-group</MenuSubTrigger>
                <MenuSubContent>
                  <GroupEditor store={store} field="subGroup" />
                </MenuSubContent>
              </MenuSub>
              <MenuSub>
                <MenuSubTrigger icon={<ListFilter size={15} />}>Load limit</MenuSubTrigger>
                <MenuSubContent>
                  {[10, 25, 50, 100, 10000].map((limit) => (
                    <MenuItem
                      key={limit}
                      onSelect={() => updateView({ options: { loadLimit: limit } })}
                    >
                      {limit === 10000 ? "All" : limit}
                      {view.options.loadLimit === limit ? " ✓" : ""}
                    </MenuItem>
                  ))}
                </MenuSubContent>
              </MenuSub>
              <MenuSeparator />
              <MenuCheckboxItem
                checked={view.locked}
                onCheckedChange={(v) => updateView({ locked: v })}
              >
                Lock views
              </MenuCheckboxItem>
              <MenuItem
                icon={<Link2 size={15} />}
                onSelect={() => {
                  navigator.clipboard.writeText(
                    `${location.origin}/${database.pageId}/v/${view.id}`,
                  );
                  toast("Link to view copied");
                }}
              >
                Copy link to view
              </MenuItem>
              {view.layout === "calendar" ? (
                <MenuItem icon={<CalendarPlus size={15} />} onSelect={() => setSubscribeOpen(true)}>
                  Subscribe
                </MenuItem>
              ) : null}
              <MenuItem
                icon={<Copy size={15} />}
                onSelect={async () => {
                  await apiPost(`/api/views/${view.id}/duplicate`);
                  refresh();
                }}
              >
                Duplicate view
              </MenuItem>
              <MenuItem
                icon={<Trash2 size={15} />}
                destructive
                onSelect={async () => {
                  await apiDelete(`/api/views/${view.id}`);
                  setViewId(undefined);
                  refresh();
                }}
              >
                Delete view
              </MenuItem>
            </MenuContent>
          </Menu>

          <NewRowButton store={store} />
        </div>
      </div>

      {view.layout === "calendar" ? (
        <CalendarFeedDialog viewId={view.id} open={subscribeOpen} onOpenChange={setSubscribeOpen} />
      ) : null}

      {filterCount ? <FilterChips store={store} /> : null}
    </div>
  );
}

function NewRowButton({ store }: { store: DatabaseStore }) {
  const { openRow } = useDatabase();
  const { toast } = useToast();
  const [templates, setTemplates] = useState<{ id: string; title: string }[] | null>(null);
  const databaseId = store.database?.pageId;

  const loadTemplates = useCallback(async () => {
    if (!databaseId) return;
    try {
      const res = await apiGet<{ templates: { id: string; title: string }[] }>(
        `/api/databases/${databaseId}/templates`,
      );
      setTemplates(res.templates ?? []);
    } catch {
      setTemplates([]);
    }
  }, [databaseId]);

  const createTemplate = async () => {
    if (!databaseId) return;
    try {
      const created = await apiPost<{ row: { id: string } }>(
        `/api/databases/${databaseId}/templates`,
        {},
      );
      await loadTemplates();
      store.refresh();
      openRow(created.row.id, "center");
    } catch (e) {
      toast((e as Error).message || "Could not create the template", { tone: "error" });
    }
  };

  const deleteTemplate = async (templateId: string, title: string) => {
    if (!confirm(`Delete the template “${title || "Untitled template"}”?`)) return;
    try {
      await apiDelete(`/api/pages/${templateId}`);
      setTemplates((prev) => prev?.filter((t) => t.id !== templateId) ?? null);
      store.refresh();
      toast("Template deleted");
    } catch (e) {
      toast((e as Error).message || "Could not delete the template", { tone: "error" });
    }
  };

  const duplicateTemplate = async (templateId: string) => {
    try {
      await apiPost(`/api/pages/${templateId}/duplicate`);
      await loadTemplates();
      store.refresh();
    } catch (e) {
      toast((e as Error).message || "Could not duplicate the template", { tone: "error" });
    }
  };

  return (
    <span className="ml-1 flex h-7 items-stretch overflow-hidden rounded-[6px] bg-[var(--accent)]">
      <button
        type="button"
        className="easel-hover px-2.5 text-[14px] font-medium text-white hover:bg-[var(--accent-hover)]"
        onClick={() => store.createRow()}
      >
        New
      </button>
      <span className="my-1 w-px shrink-0 bg-white/25" />
      <Menu
        onOpenChange={(open) => {
          if (open && !templates) void loadTemplates();
        }}
      >
        <MenuTrigger asChild>
          <button
            type="button"
            className="easel-hover flex w-6 items-center justify-center text-white hover:bg-[var(--accent-hover)]"
            aria-label="New from template"
          >
            <ChevronDown size={14} />
          </button>
        </MenuTrigger>
        <MenuContent align="end" className="w-[260px]">
          <MenuLabel>Templates</MenuLabel>
          {templates === null ? (
            <MenuItem disabled>Loading…</MenuItem>
          ) : templates.length ? (
            templates.map((t) => (
              <MenuItem
                key={t.id}
                className="pr-1"
                onSelect={() => store.createRow({}, undefined, t.id)}
              >
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="truncate">{t.title || "Untitled template"}</span>
                </span>
                <TemplateActions
                  onEdit={() => openRow(t.id, "center")}
                  onDuplicate={() => void duplicateTemplate(t.id)}
                  onDelete={() => void deleteTemplate(t.id, t.title)}
                />
              </MenuItem>
            ))
          ) : (
            <MenuItem disabled>No templates yet</MenuItem>
          )}
          <MenuSeparator />
          <MenuItem
            icon={<Plus size={15} />}
            description="Create one and fill it in"
            onSelect={() => void createTemplate()}
          >
            New template
          </MenuItem>
        </MenuContent>
      </Menu>
    </span>
  );
}

function TemplateActions({
  onEdit,
  onDuplicate,
  onDelete,
}: { onEdit: () => void; onDuplicate: () => void; onDelete: () => void }) {
  const stop = (e: React.MouseEvent, run: () => void) => {
    e.preventDefault();
    e.stopPropagation();
    run();
  };
  return (
    <span className="ml-auto flex shrink-0 items-center gap-0.5">
      <button
        type="button"
        aria-label="Edit template"
        className="easel-hover flex h-5 w-5 items-center justify-center rounded-[3px] text-[var(--text-quaternary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)]"
        onClick={(e) => stop(e, onEdit)}
      >
        <Pencil size={12} />
      </button>
      <button
        type="button"
        aria-label="Duplicate template"
        className="easel-hover flex h-5 w-5 items-center justify-center rounded-[3px] text-[var(--text-quaternary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)]"
        onClick={(e) => stop(e, onDuplicate)}
      >
        <Copy size={12} />
      </button>
      <button
        type="button"
        aria-label="Delete template"
        className="easel-hover flex h-5 w-5 items-center justify-center rounded-[3px] text-[var(--text-quaternary)] hover:bg-[var(--bg-active)] hover:text-[var(--danger)]"
        onClick={(e) => stop(e, onDelete)}
      >
        <Trash2 size={12} />
      </button>
    </span>
  );
}

function FilterChips({ store }: { store: DatabaseStore }) {
  const { database, view, updateView } = store;
  if (!database || !view?.filter?.conditions?.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1 py-1">
      {view.filter.conditions.map((condition, index) => {
        if ("conditions" in condition)
          return (
            <Chip key={index} color="blue">
              Group of {condition.conditions.length}
            </Chip>
          );
        const property = database.properties.find((p) => p.id === condition.property);
        if (!property) return null;
        const core = propertyType(property.type);
        const operatorLabel =
          (filterOperatorLabels as Record<string, string>)[condition.operator] ??
          condition.operator;
        const valueLabel = (unaryOperators as string[]).includes(condition.operator)
          ? ""
          : formatOperand(property, condition.value);
        return (
          <Chip
            key={index}
            color="default"
            onRemove={() =>
              updateView({
                filter: {
                  ...view.filter!,
                  conditions: view.filter!.conditions.filter((_, i) => i !== index),
                },
              })
            }
          >
            {property.name} {operatorLabel.toLowerCase()} {valueLabel}
          </Chip>
        );
      })}
    </div>
  );
}

function formatOperand(property: any, value: unknown): string {
  if (value === null || value === undefined) return "";
  if (["select", "status", "multi_select"].includes(property.type))
    return property.options?.find((o: any) => o.id === value)?.name ?? String(value);
  if (typeof value === "object" && value && "kind" in value)
    return String((value as any).kind).replace(/_/g, " ");
  return String(value);
}

export function countFilters(filter: any): number {
  if (!filter?.conditions) return 0;
  return filter.conditions.reduce(
    (n: number, c: any) => n + ("conditions" in c ? countFilters(c) : 1),
    0,
  );
}
