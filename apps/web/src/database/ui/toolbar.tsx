"use client";

import { useAi } from "@/ai/context";
import { cn } from "@/lib/cn";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { readLastText, writeLastChoice } from "@/lib/last-choice";
import { DescribeRecords } from "@/ui/ai/describe-records";
import { AiMark } from "@/ui/ai/mark";
import { useWorkspace } from "@/ui/app/providers";
import { addShortcut, removeShortcut, singularLabel, useShortcuts } from "@/ui/app/shortcuts";
import { CalendarFeedDialog } from "@/ui/calendar/feed-dialog";
import { useConfirm } from "@/ui/confirm";
import {
  ArrowDownUp,
  Bookmark,
  ChevronDown,
  Copy,
  FileUp,
  LayoutTemplate,
  ListFilter,
  Maximize2,
  MoreHorizontal,
  Pencil,
  Pin,
  Plus,
  Trash2,
  X,
} from "@/ui/icons";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuTrigger,
  menuItemClass,
} from "@/ui/menu";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatOperand } from "../filter-labels";
import { localeDateOrder, viewerTimezone } from "../properties/date";
import { filterOperatorLabels, unaryOperators } from "../properties/registry.types";
import type { DatabaseStore } from "../store";
import type { FilterGroup } from "../types";
import { valuesForFilter } from "../views/table/new-row";
import { AddViewButton } from "./add-view";
import { AutomationsButton } from "./automations";
import { PropertyCell } from "./cells";
import { useDatabase } from "./context";
import { DataOpsHost } from "./data-ops/host";
import { DatabaseSearch } from "./database-search";
import { useDescribedRows } from "./describe-bar";
import { FilterEditor } from "./filter-editor";
import { importRows, importSummary } from "./import-rows";
import type { LayoutId } from "./layout-meta";
import { RowLayoutDialog } from "./row-layout-dialog";
import { SortEditor } from "./sort-editor";
import { SuggestionsPanel } from "./suggestions";
import { type SettingsPanel, ViewSettingsButton } from "./view-settings";
import { ViewTabs } from "./view-tabs";

const toolbarIconClass =
  "easel-hover easel-press flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] active:bg-[var(--bg-active)] data-[state=open]:bg-[var(--bg-hover)] data-[state=open]:text-[var(--text-secondary)]";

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
  const { readOnly, suggesting } = useDatabase();
  const [feedViewId, setFeedViewId] = useState<string | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsPanel, setSettingsPanel] = useState<SettingsPanel | undefined>();
  const [freshViewId, setFreshViewId] = useState<string | null>(null);
  const freshHandled = useCallback(() => setFreshViewId(null), []);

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
      <div
        className={cn(
          "flex flex-wrap items-center gap-x-3 gap-y-1",
          compact ? "min-h-8" : "min-h-9",
        )}
      >
        <ViewTabs
          store={store}
          compact={compact}
          canEdit={!readOnly}
          ownerPageId={ownerPageId}
          freshViewId={freshViewId}
          onFreshHandled={freshHandled}
          onEditView={(viewId, panel) => {
            if (viewId !== view.id) setViewId(viewId);
            setSettingsPanel(panel);
            requestAnimationFrame(() => setSettingsOpen(true));
          }}
          onManageCalendar={setFeedViewId}
          onCreateView={readOnly || linked ? undefined : onCreateView}
          onCreated={(id) => {
            setViewId(id);
            setFreshViewId(id);
          }}
          addButton={
            readOnly ? null : (
              <AddViewButton
                store={store}
                className={toolbarIconClass}
                allowSources={!linked}
                linked={linked}
                onCreateView={onCreateView}
                onCreated={(id) => {
                  setViewId(id);
                  setFreshViewId(id);
                }}
              />
            )
          }
        />

        {/* Hidden while nobody else is here, so an empty slot takes no room from the tabs. */}
        {presence ? (
          <div className="flex shrink-0 items-center pr-1 empty:hidden">{presence}</div>
        ) : null}
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <SuggestionsPanel
            render={(property, value) => (
              <PropertyCell
                property={property}
                row={{
                  id: "",
                  title: "",
                  sortIndex: 0,
                  createdAt: "",
                  archived: false,
                  values: {},
                }}
                value={value}
                readOnly
                variant="card"
                onChange={() => {}}
              />
            )}
          />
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
                      "w-auto gap-1 px-1.5 text-[var(--accent-text)] hover:text-[var(--accent-text)] data-[state=open]:text-[var(--accent-text)]",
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
              className="w-[min(460px,var(--radix-popover-content-available-width))] p-0"
            >
              <FilterEditor store={store} aiPrompt />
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
                      "w-auto gap-1 px-1.5 text-[var(--accent-text)] hover:text-[var(--accent-text)] data-[state=open]:text-[var(--accent-text)]",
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
            startPanel={settingsPanel}
            onOpenChange={(open) => {
              setSettingsOpen(open);
              if (!open) setSettingsPanel(undefined);
            }}
            onOpenFilter={() => setFilterOpen(true)}
            onOpenSort={() => setSortOpen(true)}
            onSubscribe={() => setFeedViewId(view.id)}
          />

          {(readOnly && !suggesting) || !store.sourceAccessible || !rowTools ? null : (
            <NewRowButton store={store} />
          )}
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

      <div
        key={view.id}
        className="easel-collapse-rows"
        data-open={filterCount > 0 && rowTools && !view.options.hideFilterBar}
      >
        <div className="min-h-0 overflow-hidden">
          <FilterChips store={store} onEdit={() => setFilterOpen(true)} />
        </div>
      </div>
    </div>
  );
}

/** The "last choice" value for a template picked from the New menu's "Blank row" item. */
export const BLANK_CHOICE = "blank";

/**
 * The template a plain New click uses: the database's explicit default if it has one, else the
 * template this person last made a row from here, if it still exists, else no template (blank).
 */
export function templateForNewRow({
  defaultTemplateId,
  remembered,
  templateIds,
}: {
  defaultTemplateId: string | null;
  remembered: string | null;
  templateIds: readonly string[];
}): string | undefined {
  if (defaultTemplateId) return defaultTemplateId;
  if (remembered && remembered !== BLANK_CHOICE && templateIds.includes(remembered)) {
    return remembered;
  }
  return undefined;
}

function NewRowButton({ store }: { store: DatabaseStore }) {
  const { openRow, members, pageRefs } = useDatabase();
  const fileInput = useRef<HTMLInputElement | null>(null);
  const { toast } = useToast();
  const confirm = useConfirm();
  const [templates, setTemplates] = useState<{ id: string; title: string }[] | null>(null);
  const databaseId = store.database?.pageId;
  const defaultTemplateId = store.database?.defaultTemplateId ?? null;
  const { workspace, user } = useWorkspace();
  const shortcuts = useShortcuts(workspace.id);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const ai = useAi();
  const [describeOpen, setDescribeOpen] = useState(false);
  // Set when "Describe with AI" is picked. The prompt opens only once the menu has gone: opened
  // while the menu is still closing, it lands over the item under the pointer, the menu takes
  // focus back as the pointer "leaves" that item, and the popover reads that as focus moving
  // away and closes at once.
  const describeRequested = useRef(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  // Like the table's own "+ New": a row added while the view filters on "Status is Doing"
  // starts as Doing instead of vanishing from the view the moment it's made.
  // The row shows at once; this resolves when the server has it, so the busy guard below
  // still covers the whole request.
  const create = async (templateId?: string) => {
    const row = await store.createRow(
      valuesForFilter(
        store.localState.filter ?? store.view?.filter,
        store.database?.properties ?? [],
        user.id,
      ),
      undefined,
      templateId,
    );
    if (row) await store.whenCreated(row.id);
    return row;
  };

  // Remembered per database and person, so a plain New repeats the template they last used here.
  const lastKey = databaseId ? `db-template:${databaseId}` : null;
  const rememberLast = (value: string) => {
    if (lastKey) writeLastChoice(lastKey, user.id, value);
  };
  const createFromMenu = (templateId: string | undefined) => {
    rememberLast(templateId ?? BLANK_CHOICE);
    create(templateId);
  };

  // A click while the previous one is still making its row is ignored: a double-click would
  // otherwise make two rows, since the template list may load between the clicks.
  const newRowBusy = useRef(false);
  const newRow = async () => {
    if (newRowBusy.current) return;
    newRowBusy.current = true;
    try {
      const remembered = !defaultTemplateId && lastKey ? readLastText(lastKey, user.id) : null;
      if (!remembered || remembered === BLANK_CHOICE)
        return await create(defaultTemplateId ?? undefined);
      const list = templates ?? (await loadTemplates());
      const id = templateForNewRow({
        defaultTemplateId,
        remembered,
        templateIds: list.map((t) => t.id),
      });
      if (!id) return await create();
      await create(id);
      const title = list.find((t) => t.id === id)?.title || "Untitled template";
      toast(`New from ${title}`, {
        action: { label: "Use blank", onClick: () => rememberLast(BLANK_CHOICE) },
      });
    } finally {
      newRowBusy.current = false;
    }
  };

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
    } else if (!addShortcut(workspace.id, { label, databaseId, templateId })) {
      toast("Sidebar shortcuts are full — remove one to add another", { tone: "warning" });
    }
  };

  const loadTemplates = useCallback(async () => {
    if (!databaseId) return [];
    try {
      const res = await apiGet<{ templates: { id: string; title: string }[] }>(
        `/api/databases/${databaseId}/templates`,
      );
      const list = res.templates ?? [];
      setTemplates(list);
      return list;
    } catch {
      setTemplates([]);
      return [];
    }
  }, [databaseId]);
  // A remembered template means New will need the list, so load it ahead of the first click.
  useEffect(() => {
    const remembered = !defaultTemplateId && lastKey ? readLastText(lastKey, user.id) : null;
    if (remembered && remembered !== BLANK_CHOICE) void loadTemplates();
  }, [lastKey, defaultTemplateId, loadTemplates, user.id]);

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

  // Rows from a spreadsheet file join this database, lined up with its properties by name.
  const importFile = async (file: File) => {
    try {
      const result = await importRows(store, await file.text(), {
        members,
        pages: pageRefs,
        timezone: viewerTimezone(),
        dateOrder: localeDateOrder(),
      });
      if (!result?.rows) {
        toast(`“${file.name}” has no rows to import`, { tone: "error" });
        return;
      }
      toast(importSummary(result), {
        action: {
          label: "Undo",
          onClick: () =>
            void result
              .undo()
              .catch((e) =>
                toast((e as Error).message || "That import could not be undone", { tone: "error" }),
              ),
        },
      });
    } catch (e) {
      toast((e as Error).message || `“${file.name}” could not be imported`, { tone: "error" });
    }
  };

  // Rows made from a description arrive through the same refresh as any others.
  const afterDescribed = useDescribedRows(store);
  const described = async (result: Parameters<typeof afterDescribed>[0]) => {
    setDescribeOpen(false);
    await afterDescribed(result);
  };

  return (
    <Popover open={describeOpen} onOpenChange={setDescribeOpen}>
      <PopoverAnchor asChild>
        <span className="ml-1 flex h-7 shrink-0 items-stretch rounded-[6px] bg-[var(--accent-fill)]">
          <input
            ref={fileInput}
            type="file"
            accept=".csv,.tsv,text/csv,text/tab-separated-values"
            className="hidden"
            aria-hidden
            tabIndex={-1}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void importFile(file);
            }}
          />
          <button
            type="button"
            className="easel-hover rounded-l-[6px] px-2.5 text-[14px] font-medium text-white hover:bg-[var(--accent-fill-hover)] active:brightness-95"
            onClick={() => void newRow()}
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
                ref={menuButton}
                type="button"
                className="easel-hover flex w-6 items-center justify-center rounded-r-[6px] text-white hover:bg-[var(--accent-fill-hover)] active:brightness-95 data-[state=open]:bg-[var(--accent-fill-hover)]"
                aria-label="New from template"
              >
                <ChevronDown size={14} />
              </button>
            </MenuTrigger>
            <MenuContent
              align="end"
              className="w-[320px]"
              onCloseAutoFocus={(event) => {
                if (!describeRequested.current) return;
                describeRequested.current = false;
                event.preventDefault();
                setDescribeOpen(true);
              }}
            >
              {ai.can("autofill") && databaseId ? (
                <>
                  <MenuItem
                    icon={<AiMark size={15} />}
                    description="Add several rows from a few sentences or rough notes"
                    onSelect={() => {
                      describeRequested.current = true;
                    }}
                  >
                    Describe with AI…
                  </MenuItem>
                  <MenuSeparator />
                </>
              ) : null}
              {templates?.length ? (
                <>
                  <MenuItem
                    description="Start with no template"
                    onSelect={() => createFromMenu(undefined)}
                  >
                    Blank row
                  </MenuItem>
                  <MenuLabel>Templates</MenuLabel>
                </>
              ) : null}
              {templates === null ? (
                <div className="flex flex-col gap-2 px-2 py-2" aria-hidden>
                  <Skeleton className="h-3.5 w-36" />
                  <Skeleton className="h-3.5 w-28" />
                </div>
              ) : templates.length ? (
                templates.map((t) => (
                  <div key={t.id} className="flex items-center gap-0.5">
                    <MenuItem className="min-w-0 flex-1" onSelect={() => createFromMenu(t.id)}>
                      <span className="flex min-w-0 flex-1 items-center gap-2">
                        <span className="truncate">{t.title || "Untitled template"}</span>
                        {t.id === defaultTemplateId ? (
                          <span className="shrink-0 rounded-[4px] bg-[var(--bg-hover)] px-1 text-[11px] leading-[16px] text-[var(--text-secondary)]">
                            Default
                          </span>
                        ) : null}
                      </span>
                    </MenuItem>
                    <TemplateActions
                      title={t.title || "Untitled template"}
                      isDefault={t.id === defaultTemplateId}
                      onToggleDefault={() =>
                        void setDefault(t.id === defaultTemplateId ? null : t.id)
                      }
                      inSidebar={shortcuts.some(
                        (s) => s.databaseId === databaseId && s.templateId === t.id,
                      )}
                      onToggleSidebar={() => toggleShortcut(t.id, t.title || "Untitled template")}
                      onEdit={() => openRow(t.id, "center")}
                      onDuplicate={() => void duplicateTemplate(t.id)}
                      onDelete={() => void deleteTemplate(t.id, t.title)}
                    />
                  </div>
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
              <MenuItem
                icon={<FileUp size={15} />}
                description="Add its rows here, matching columns by name"
                onSelect={() => fileInput.current?.click()}
              >
                Import CSV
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
      </PopoverAnchor>
      {describeOpen && databaseId ? (
        <PopoverContent
          align="end"
          className="w-[min(520px,calc(100vw-24px))] p-0"
          onOpenAutoFocus={(event) => event.preventDefault()}
          // Anchored rather than triggered, so Radix has no button to hand focus back to.
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            menuButton.current?.focus({ preventScroll: true });
          }}
        >
          <DescribeRecords
            target={{ databaseId, viewId: store.view?.id }}
            placeholder="Describe what to add, like “three launch tasks: design review Friday with Ada, copy edit Thursday (high)”"
            onClose={() => setDescribeOpen(false)}
            onCreated={(result) => void described(result)}
          />
        </PopoverContent>
      ) : null}
    </Popover>
  );
}

/**
 * A template's own actions, in a sub-menu off its "…" so the arrow keys reach them like any
 * other menu row (and the pointer gets one target instead of five small ones).
 */
function TemplateActions({
  title,
  isDefault,
  onToggleDefault,
  inSidebar,
  onToggleSidebar,
  onEdit,
  onDuplicate,
  onDelete,
}: {
  title: string;
  isDefault: boolean;
  onToggleDefault: () => void;
  inSidebar: boolean;
  onToggleSidebar: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  return (
    <MenuSub>
      <DropdownMenu.SubTrigger
        aria-label={`Options for ${title}`}
        className={cn(
          menuItemClass,
          "w-7 shrink-0 justify-center px-0 text-[var(--text-secondary)] data-[state=open]:bg-[var(--bg-hover)]",
        )}
      >
        <MoreHorizontal size={15} />
      </DropdownMenu.SubTrigger>
      <MenuSubContent className="w-[230px]">
        <MenuItem icon={<Bookmark size={15} />} onSelect={onToggleDefault}>
          {isDefault ? "Remove as default" : "Set as default"}
        </MenuItem>
        <MenuItem icon={<Pin size={15} />} onSelect={onToggleSidebar}>
          {inSidebar ? "Remove from sidebar" : "Add to sidebar"}
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={<Pencil size={15} />} onSelect={onEdit}>
          Edit template
        </MenuItem>
        <MenuItem icon={<Copy size={15} />} onSelect={onDuplicate}>
          Duplicate
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={<Trash2 size={15} />} destructive onSelect={onDelete}>
          Delete
        </MenuItem>
      </MenuSubContent>
    </MenuSub>
  );
}

/** A rule as it reads on its chip: "Status is not Done", or just "Priority" until a value is picked. */
function chipLabel(
  condition: { property: string; operator: string; value?: unknown },
  store: DatabaseStore,
): string | null {
  const property = store.database?.properties.find((p) => p.id === condition.property);
  if (!property) return null;
  const unary = (unaryOperators as string[]).includes(condition.operator);
  const value = unary ? "" : formatOperand(property, condition.value, store.members);
  if (!unary && !value) return property.name;
  const operator = (
    (filterOperatorLabels as Record<string, string>)[condition.operator] ?? condition.operator
  ).toLowerCase();
  return unary ? `${property.name} ${operator}` : `${property.name} ${operator} ${value}`;
}

function FilterChips({ store, onEdit }: { store: DatabaseStore; onEdit: () => void }) {
  const { database, view, updateView } = store;
  const { toast } = useToast();
  if (!database || !view?.filter?.conditions?.length) return null;
  const filter: FilterGroup = view.filter;

  const remove = (index: number, label: string) => {
    const before = filter;
    void updateView({
      filter: { ...filter, conditions: filter.conditions.filter((_, i) => i !== index) },
    });
    toast(`Removed “${label}”`, {
      action: { label: "Undo", onClick: () => void updateView({ filter: before }, view.id) },
    });
  };

  return (
    <div className="flex flex-wrap items-center gap-1 py-1">
      {filter.conditions.map((condition, index) => {
        const label =
          "conditions" in condition
            ? `Advanced filter, ${condition.conditions.length} ${condition.conditions.length === 1 ? "rule" : "rules"}`
            : chipLabel(condition, store);
        if (!label) return null;
        return (
          <span
            key={index}
            className="inline-flex h-6 min-w-0 max-w-full items-center rounded-full bg-[var(--accent-bg)] text-[13px] text-[var(--text-primary)]"
          >
            <button
              type="button"
              title={label}
              onClick={onEdit}
              className="easel-hover h-full min-w-0 truncate rounded-l-full pl-2 pr-1 hover:bg-[var(--bg-hover)] focus-visible:outline-offset-[-2px]"
            >
              {label}
            </button>
            <button
              type="button"
              aria-label={`Remove filter: ${label}`}
              onClick={() => remove(index, label)}
              className="easel-hover flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:outline-offset-[-2px]"
            >
              <X size={14} />
            </button>
          </span>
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
