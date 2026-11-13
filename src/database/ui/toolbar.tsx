"use client";

import { cn } from "@/lib/cn";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { useWorkspace } from "@/ui/app/providers";
import { addShortcut, removeShortcut, singularLabel, useShortcuts } from "@/ui/app/shortcuts";
import { iconButtonSmClass } from "@/ui/button";
import { CalendarFeedDialog } from "@/ui/calendar/feed-dialog";
import { Chip } from "@/ui/chip";
import { useConfirm } from "@/ui/confirm";
import {
  ArrowDownUp,
  Bookmark,
  ChevronDown,
  Copy,
  LayoutTemplate,
  ListFilter,
  Maximize2,
  Pencil,
  Pin,
  Plus,
  Trash2,
} from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useCallback, useEffect, useState } from "react";
import { formatOperand } from "../filter-labels";
import { propertyType } from "../properties/registry";
import { filterOperatorLabels, unaryOperators } from "../properties/registry.types";
import type { DatabaseStore } from "../store";
import { AddViewButton } from "./add-view";
import { AutomationsButton } from "./automations";
import { useDatabase } from "./context";
import { DataOpsHost } from "./data-ops/host";
import { DatabaseSearch } from "./database-search";
import { FilterEditor } from "./filter-editor";
import type { LayoutId } from "./layout-meta";
import { RowLayoutDialog } from "./row-layout-dialog";
import { SortEditor } from "./sort-editor";
import { ViewSettingsButton } from "./view-settings";
import { ViewTabs } from "./view-tabs";

const toolbarIconClass =
  "easel-hover easel-press flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] active:bg-[var(--bg-active)] data-[state=open]:bg-[var(--bg-hover)] data-[state=open]:text-[var(--text-secondary)]";

export function DatabaseToolbar({
  store,
  inline,
  linked,
  ownerPageId,
  onCreateView,
  onOpenFullPage,
  presence,
}: {
  store: DatabaseStore;
  inline?: boolean;
  linked?: boolean;
  ownerPageId?: string | null;
  onCreateView: (layout: LayoutId, sourceId: string) => Promise<string | null>;
  onOpenFullPage?: () => void;
  /** Who else is looking at this database (collaboration avatars). */
  presence?: React.ReactNode;
}) {
  const { database, view, setViewId } = store;
  const { readOnly } = useDatabase();
  const [feedViewId, setFeedViewId] = useState<string | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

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
  const compact = !!inline || !!linked;
  const rowTools = view.layout !== "dashboard" && view.layout !== "form";

  return (
    <div className="flex flex-col gap-1">
      <div className={cn("flex items-center gap-3", compact ? "min-h-8" : "min-h-9")}>
        <ViewTabs
          store={store}
          compact={compact}
          canEdit={!readOnly}
          ownerPageId={ownerPageId}
          onEditView={(viewId) => {
            if (viewId !== view.id) setViewId(viewId);
            requestAnimationFrame(() => setSettingsOpen(true));
          }}
          onManageCalendar={setFeedViewId}
          addButton={
            readOnly ? null : (
              <AddViewButton
                store={store}
                className={toolbarIconClass}
                allowSources={!linked}
                linked={linked}
                onCreateView={onCreateView}
                onCreated={(id) => setViewId(id)}
              />
            )
          }
        />

        {presence ? <div className="flex shrink-0 items-center pr-1">{presence}</div> : null}
        <div className="flex shrink-0 items-center gap-0.5">
          <Popover open={filterOpen} onOpenChange={setFilterOpen}>
            <Tooltip
              label={filterCount ? `Filter · ${filterCount} active` : "Filter"}
              disabled={filterOpen}
            >
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label={filterCount ? `Filter, ${filterCount} active` : "Filter"}
                  className={cn(
                    toolbarIconClass,
                    filterCount &&
                      "w-auto gap-1 px-1.5 text-[var(--accent)] hover:text-[var(--accent)] data-[state=open]:text-[var(--accent)]",
                    !rowTools && "hidden",
                  )}
                >
                  <ListFilter size={16} />
                  {filterCount ? (
                    <span className="text-[13px] font-medium tabular-nums">{filterCount}</span>
                  ) : null}
                </button>
              </PopoverTrigger>
            </Tooltip>
            <PopoverContent
              align="end"
              collisionPadding={16}
              className="w-[min(420px,var(--radix-popover-content-available-width))] p-0"
            >
              <FilterEditor store={store} />
            </PopoverContent>
          </Popover>

          <Popover open={sortOpen} onOpenChange={setSortOpen}>
            <Tooltip label={sortCount ? `Sort · ${sortCount} active` : "Sort"} disabled={sortOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label={sortCount ? `Sort, ${sortCount} active` : "Sort"}
                  className={cn(
                    toolbarIconClass,
                    sortCount &&
                      "w-auto gap-1 px-1.5 text-[var(--accent)] hover:text-[var(--accent)] data-[state=open]:text-[var(--accent)]",
                    !rowTools && "hidden",
                  )}
                >
                  <ArrowDownUp size={16} />
                  {sortCount ? (
                    <span className="text-[13px] font-medium tabular-nums">{sortCount}</span>
                  ) : null}
                </button>
              </PopoverTrigger>
            </Tooltip>
            <PopoverContent
              align="end"
              collisionPadding={16}
              className="w-[min(360px,var(--radix-popover-content-available-width))] p-0"
            >
              <SortEditor store={store} />
            </PopoverContent>
          </Popover>

          {readOnly ? null : (
            <span className="contents max-sm:hidden">
              <AutomationsButton databaseId={database.pageId} />
            </span>
          )}

          {rowTools ? <DatabaseSearch store={store} iconClass={toolbarIconClass} /> : null}

          {inline && onOpenFullPage ? (
            <Tooltip label="Open as full page">
              <button
                type="button"
                className={toolbarIconClass}
                onClick={onOpenFullPage}
                aria-label="Open as full page"
              >
                <Maximize2 size={16} />
              </button>
            </Tooltip>
          ) : null}

          <ViewSettingsButton
            store={store}
            className={toolbarIconClass}
            inline={inline}
            linked={linked}
            open={settingsOpen}
            onOpenChange={setSettingsOpen}
            onOpenFilter={() => setFilterOpen(true)}
            onOpenSort={() => setSortOpen(true)}
            onSubscribe={() => setFeedViewId(view.id)}
          />

          {readOnly || !store.sourceAccessible || !rowTools ? null : <NewRowButton store={store} />}
        </div>
      </div>

      {readOnly ? null : <DataOpsHost store={store} />}

      {feedViewId ? (
        <CalendarFeedDialog
          viewId={feedViewId}
          open
          onOpenChange={(open) => !open && setFeedViewId(null)}
        />
      ) : null}

      <div key={view.id} className="easel-collapse-rows" data-open={filterCount > 0 && rowTools}>
        <div className="min-h-0 overflow-hidden">
          <FilterChips store={store} />
        </div>
      </div>
    </div>
  );
}

function NewRowButton({ store }: { store: DatabaseStore }) {
  const { openRow } = useDatabase();
  const { toast } = useToast();
  const confirm = useConfirm();
  const [templates, setTemplates] = useState<{ id: string; title: string }[] | null>(null);
  const databaseId = store.database?.pageId;
  const defaultTemplateId = store.database?.defaultTemplateId ?? null;
  const { workspace } = useWorkspace();
  const shortcuts = useShortcuts(workspace.id);
  const [layoutOpen, setLayoutOpen] = useState(false);

  useEffect(() => setTemplates(null), [databaseId]);

  const setDefault = async (templateId: string | null) => {
    if (!databaseId) return;
    try {
      await apiPatch(`/api/databases/${databaseId}/settings`, { defaultTemplateId: templateId });
      store.refresh();
      toast(templateId ? "Default template set" : "Default template removed");
    } catch (e) {
      toast((e as Error).message || "Could not change the default template", { tone: "error" });
    }
  };

  const toggleShortcut = (templateId: string | null, label: string) => {
    if (!databaseId) return;
    const existing = shortcuts.find(
      (s) => s.databaseId === databaseId && s.templateId === templateId,
    );
    if (existing) {
      removeShortcut(workspace.id, existing.id);
      toast("Removed from sidebar");
    } else {
      addShortcut(workspace.id, { label, databaseId, templateId });
      toast("Added to sidebar");
    }
  };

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
    if (
      !(await confirm({
        title: `Delete the template “${title || "Untitled template"}”?`,
        description: "Pages already created from it are kept.",
        confirmLabel: "Delete template",
      }))
    )
      return;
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
    <span className="ml-1 flex h-7 shrink-0 items-stretch rounded-[8px] bg-[var(--accent-fill)]">
      <button
        type="button"
        className="easel-hover rounded-l-[8px] px-2.5 text-[14px] font-medium text-white hover:bg-[var(--accent-fill-hover)] active:brightness-95"
        onClick={() => store.createRow({}, undefined, defaultTemplateId ?? undefined)}
      >
        New
      </button>
      <span aria-hidden className="my-1 w-px shrink-0 bg-white/25" />
      <Menu
        onOpenChange={(open) => {
          if (open && !templates) void loadTemplates();
        }}
      >
        <MenuTrigger asChild>
          <button
            type="button"
            className="easel-hover flex w-6 items-center justify-center rounded-r-[8px] text-white hover:bg-[var(--accent-fill-hover)] active:brightness-95 data-[state=open]:bg-[var(--accent-fill-hover)]"
            aria-label="New from template"
          >
            <ChevronDown size={14} />
          </button>
        </MenuTrigger>
        <MenuContent align="end" className="w-[320px]">
          {templates?.length ? <MenuLabel>Templates</MenuLabel> : null}
          {templates === null ? (
            <div className="flex flex-col gap-2 px-2 py-2" aria-hidden>
              <Skeleton className="h-3.5 w-36" />
              <Skeleton className="h-3.5 w-28" />
            </div>
          ) : templates.length ? (
            templates.map((t) => (
              <MenuItem
                key={t.id}
                className="pr-1"
                onSelect={() => store.createRow({}, undefined, t.id)}
              >
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="truncate">{t.title || "Untitled template"}</span>
                  {t.id === defaultTemplateId ? (
                    <span className="shrink-0 rounded-[4px] bg-[var(--bg-hover)] px-1 text-[11px] leading-[16px] text-[var(--text-secondary)]">
                      Default
                    </span>
                  ) : null}
                </span>
                <TemplateActions
                  isDefault={t.id === defaultTemplateId}
                  onToggleDefault={() => void setDefault(t.id === defaultTemplateId ? null : t.id)}
                  inSidebar={shortcuts.some(
                    (s) => s.databaseId === databaseId && s.templateId === t.id,
                  )}
                  onToggleSidebar={() => toggleShortcut(t.id, t.title || "Untitled template")}
                  onEdit={() => openRow(t.id, "center")}
                  onDuplicate={() => void duplicateTemplate(t.id)}
                  onDelete={() => void deleteTemplate(t.id, t.title)}
                />
              </MenuItem>
            ))
          ) : null}
          <MenuSeparator />
          <MenuItem
            icon={<Plus size={15} />}
            description="Create one and fill it in"
            onSelect={() => void createTemplate()}
          >
            New template
          </MenuItem>
          <MenuItem
            icon={<LayoutTemplate size={15} />}
            description="Change the structure of every page"
            onSelect={() => setLayoutOpen(true)}
          >
            Customize layout
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            icon={<Pin size={15} />}
            onSelect={() =>
              toggleShortcut(null, `New ${singularLabel(store.database?.title ?? "")}`)
            }
          >
            {shortcuts.some((s) => s.databaseId === databaseId && s.templateId === null)
              ? `Remove “New ${singularLabel(store.database?.title ?? "")}” from sidebar`
              : `Add “New ${singularLabel(store.database?.title ?? "")}” to sidebar`}
          </MenuItem>
        </MenuContent>
      </Menu>
      {layoutOpen ? (
        <RowLayoutDialog
          store={store}
          templates={templates ?? []}
          onClose={() => setLayoutOpen(false)}
        />
      ) : null}
    </span>
  );
}

const templateActionClass = cn(iconButtonSmClass, "text-[var(--text-tertiary)]");

function TemplateActions({
  isDefault,
  onToggleDefault,
  inSidebar,
  onToggleSidebar,
  onEdit,
  onDuplicate,
  onDelete,
}: {
  isDefault: boolean;
  onToggleDefault: () => void;
  inSidebar: boolean;
  onToggleSidebar: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const stop = (e: React.MouseEvent, run: () => void) => {
    e.preventDefault();
    e.stopPropagation();
    run();
  };
  return (
    <span className="ml-auto flex shrink-0 items-center">
      <button
        type="button"
        aria-label={isDefault ? "Remove as default template" : "Set as default template"}
        aria-pressed={isDefault}
        title={isDefault ? "Remove as default" : "Set as default"}
        className={cn(
          templateActionClass,
          isDefault && "text-[var(--accent)] hover:text-[var(--accent)]",
        )}
        onClick={(e) => stop(e, onToggleDefault)}
      >
        <Bookmark size={14} />
      </button>
      <button
        type="button"
        aria-label={inSidebar ? "Remove from sidebar" : "Add to sidebar"}
        aria-pressed={inSidebar}
        title={inSidebar ? "Remove from sidebar" : "Add to sidebar"}
        className={cn(
          templateActionClass,
          inSidebar && "text-[var(--accent)] hover:text-[var(--accent)]",
        )}
        onClick={(e) => stop(e, onToggleSidebar)}
      >
        <Pin size={14} />
      </button>
      <button
        type="button"
        aria-label="Edit template"
        title="Edit"
        className={templateActionClass}
        onClick={(e) => stop(e, onEdit)}
      >
        <Pencil size={14} />
      </button>
      <button
        type="button"
        aria-label="Duplicate template"
        title="Duplicate"
        className={templateActionClass}
        onClick={(e) => stop(e, onDuplicate)}
      >
        <Copy size={14} />
      </button>
      <button
        type="button"
        aria-label="Delete template"
        title="Delete"
        className={cn(templateActionClass, "hover:text-[var(--danger)]")}
        onClick={(e) => stop(e, onDelete)}
      >
        <Trash2 size={14} />
      </button>
    </span>
  );
}

function FilterChips({ store }: { store: DatabaseStore }) {
  const { database, view, updateView, members } = store;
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
          : formatOperand(property, condition.value, members);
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

export function countFilters(filter: any): number {
  if (!filter?.conditions) return 0;
  return filter.conditions.reduce(
    (n: number, c: any) => n + ("conditions" in c ? countFilters(c) : 1),
    0,
  );
}
