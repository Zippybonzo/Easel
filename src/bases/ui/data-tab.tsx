"use client";

import { cn } from "@/lib/cn";
import { apiPatch, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { EmptyState } from "@/ui/empty-state";
import { Icon } from "@/ui/icon";
import {
  ChevronDown,
  Copy,
  Lock,
  MoreHorizontal,
  PanelLeft,
  Pencil,
  Plus,
  Trash2,
  Upload,
  User,
  Users,
} from "@/ui/icons";
import { Input } from "@/ui/inputs";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@/ui/menu";
import { RevealOnReady } from "@/ui/reveal";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import dynamic from "next/dynamic";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { BaseCursor, Room } from "../collab";
import type { BaseView, RecordDTO, ViewConfig, ViewType } from "../types";
import { ROW_HEIGHTS } from "../types";
import { baseDelete, basePatch, basePost } from "./api";
import { BaseOverride } from "./context";
import { useBase } from "./context";
import { Grid, type RowSelection, emptySelection } from "./grid/grid";
import { visibleFields } from "./grid/layout";
import { ImportDialog } from "./import-dialog";
import { BaseSuggestionsButton, useBaseSuggestions } from "./suggestions";

const QueryDialog = dynamic(() => import("./query-dialog").then((m) => m.QueryDialog), {
  ssr: false,
});
import { useWorkspace } from "@/ui/app/providers";
import { useBaseAiExpiry, useBaseAiLive } from "./ai-live";
import { VIEW_META } from "./meta";
import { type RecordActions, type UndoStack, recordActions } from "./mutations";
import { RecordPanel } from "./record-panel";
import { type QuerySpec, RecordWindow } from "./records";
import { BoardSkeleton, CalendarGridSkeleton, CardsSkeleton, GridSkeleton } from "./skeletons";
import { Toolbar } from "./toolbar";
import { CalendarView } from "./views/calendar";
import { GalleryView } from "./views/gallery";
import { KanbanView } from "./views/kanban";

export type DataRoute = { tableId: string; viewId: string; recordId?: number | null };

/** The `?at=` path of a table, view and (optionally) an open record. */
export const dataPath = (data: DataRoute) =>
  `t/${data.tableId}/v/${data.viewId}${data.recordId ? `/r/${data.recordId}` : ""}`;

function TableTabs({
  active,
  onSelect,
  onImport,
}: { active: string; onSelect: (tableId: string, viewId?: string) => void; onImport: () => void }) {
  const { bundle, baseId, canManage, setSchema } = useBase();
  const { toast } = useToast();
  const confirm = useConfirm();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const discard = useRef(false);
  const tables = [...bundle.tables].sort((a, b) => a.position - b.position);
  const create = async () => {
    try {
      const res = await apiPost<{ tableId: string; viewId: string; schema: never }>(
        `/api/bases/${baseId}/tables`,
        { name: `Table ${tables.length + 1}` },
      );
      setSchema(res.schema);
      onSelect(res.tableId, res.viewId);
    } catch (e) {
      toast((e as Error).message || "Could not add the table", { tone: "error" });
    }
  };
  const rename = async (id: string, current: string) => {
    setRenaming(null);
    const next = draft.trim();
    if (discard.current || !next || next === current) {
      discard.current = false;
      return;
    }
    try {
      const res = await apiPatch<{ schema: never }>(`/api/bases/${baseId}/tables/${id}`, {
        name: next,
      });
      setSchema(res.schema);
    } catch (e) {
      toast((e as Error).message || "Could not rename the table", { tone: "error" });
    }
  };
  const remove = async (id: string, name: string) => {
    if (
      !(await confirm({
        title: `Delete “${name}”?`,
        description: "Its records, fields and views are deleted with it.",
        confirmLabel: "Delete table",
      }))
    )
      return;
    try {
      const body = await baseDelete<{ schema: never }>(`/api/bases/${baseId}/tables/${id}`);
      setSchema(body.schema);
      const next = tables.find((t) => t.id !== id);
      if (next) onSelect(next.id);
    } catch (e) {
      toast((e as Error).message || "Could not delete the table", { tone: "error" });
    }
  };
  return (
    <div
      className="flex h-10 shrink-0 items-end gap-0.5 overflow-x-auto border-b border-[var(--border)] px-3 [scrollbar-width:none]"
      role="tablist"
      aria-label="Tables"
    >
      {tables.map((t) =>
        renaming === t.id ? (
          <Input
            key={t.id}
            autoFocus
            value={draft}
            aria-label="Table name"
            maxLength={120}
            onChange={(e) => setDraft(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={() => void rename(t.id, t.name)}
            onKeyDown={(e) => {
              if (e.key === "Escape") discard.current = true;
              if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
            }}
            className="mb-1 h-7 w-[160px] shrink-0"
          />
        ) : (
          <div key={t.id} className="relative flex shrink-0 items-center">
            <button
              type="button"
              role="tab"
              aria-selected={t.id === active}
              onClick={() => onSelect(t.id)}
              onDoubleClick={() => {
                if (!canManage) return;
                setDraft(t.name);
                setRenaming(t.id);
              }}
              className={cn(
                "easel-hover relative flex h-9 items-center rounded-t-[6px] px-3 text-[14px]",
                t.id === active
                  ? "font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]",
                // The options chevron sits inside the active tab's right padding.
                canManage && t.id === active && "pr-7",
              )}
            >
              <span className="max-w-[200px] truncate">{t.name}</span>
              {t.id === active ? (
                <span
                  aria-hidden
                  className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-[var(--text-primary)]"
                />
              ) : null}
            </button>
            {canManage && t.id === active ? (
              <Menu modal={false}>
                <MenuTrigger asChild>
                  <button
                    type="button"
                    aria-label={`${t.name} options`}
                    className="easel-hover absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] data-[state=open]:bg-[var(--bg-hover)] data-[state=open]:text-[var(--text-secondary)]"
                  >
                    <ChevronDown size={14} />
                  </button>
                </MenuTrigger>
                <MenuContent>
                  <MenuItem
                    icon={<Pencil size={15} />}
                    onSelect={() => {
                      setDraft(t.name);
                      setRenaming(t.id);
                    }}
                  >
                    Rename table
                  </MenuItem>
                  {tables.length > 1 ? (
                    <>
                      <MenuSeparator />
                      <MenuItem
                        destructive
                        icon={<Trash2 size={15} />}
                        onSelect={() => void remove(t.id, t.name)}
                      >
                        Delete table
                      </MenuItem>
                    </>
                  ) : null}
                </MenuContent>
              </Menu>
            ) : null}
          </div>
        ),
      )}
      {canManage ? (
        <Menu modal={false}>
          <MenuTrigger asChild>
            <button
              type="button"
              className="easel-hover mb-1 ml-1 flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] px-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] data-[state=open]:bg-[var(--bg-hover)]"
            >
              <Plus size={14} aria-hidden /> Add or import
            </button>
          </MenuTrigger>
          <MenuContent className="w-[240px]">
            <MenuItem
              icon={<Plus size={15} />}
              description="An empty table with a name field"
              onSelect={() => void create()}
            >
              Start from scratch
            </MenuItem>
            <MenuItem
              icon={<Upload size={15} />}
              description="CSV, Excel, Google Sheets, a URL, or another Easel database"
              onSelect={onImport}
            >
              Import data
            </MenuItem>
          </MenuContent>
        </Menu>
      ) : null}
    </div>
  );
}

function ViewSidebar({
  tableId,
  activeViewId,
  onSelect,
  onCollapse,
}: {
  tableId: string;
  activeViewId: string;
  onSelect: (viewId: string) => void;
  onCollapse: () => void;
}) {
  const { viewsOf, baseId, canEdit, setSchema, fieldsOf, refresh } = useBase();
  const { toast } = useToast();
  const confirm = useConfirm();
  const views = viewsOf(tableId);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [creating, setCreating] = useState<ViewType | null>(null);
  const create = async (type: ViewType) => {
    if (creating) return;
    setCreating(type);
    const fields = fieldsOf(tableId);
    const config: ViewConfig = {};
    if (type === "kanban")
      config.stackFieldId = fields.find((f) => f.type === "single_select")?.id ?? null;
    if (type === "calendar") config.dateFieldId = fields.find((f) => f.type === "date")?.id ?? null;
    if (type === "gallery")
      config.coverFieldId = fields.find((f) => f.type === "attachment")?.id ?? null;
    try {
      const res = await basePost<{ view: BaseView; schema: never }>(
        `/api/bases/${baseId}/tables/${tableId}/views`,
        {
          name: `${VIEW_META[type].label} view`,
          type,
          config,
        },
      );
      setSchema(res.schema);
      onSelect(res.view.id);
    } catch (e) {
      toast((e as Error).message || "Could not create the view", { tone: "error" });
    } finally {
      setCreating(null);
    }
  };
  return (
    <nav
      className="hidden w-[240px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--bg-sidebar)] md:flex"
      aria-label="Views"
    >
      <div className="flex h-11 shrink-0 items-center justify-between pl-4 pr-2">
        <span className="text-[12px] font-medium text-[var(--text-tertiary)]">Views</span>
        <Tooltip label="Hide views">
          <Button size="iconSm" variant="subtle" aria-label="Hide views" onClick={onCollapse}>
            <PanelLeft size={14} />
          </Button>
        </Tooltip>
      </div>
      <div className="easel-scroll flex min-h-0 flex-1 flex-col gap-px overflow-y-auto px-2 pb-2">
        {views.map((v) => (
          <ViewRow
            key={v.id}
            view={v}
            active={v.id === activeViewId}
            canEdit={canEdit}
            canDelete={views.length > 1}
            renaming={renaming === v.id}
            draft={draft}
            setDraft={setDraft}
            onRename={() => {
              setDraft(v.name);
              setRenaming(v.id);
            }}
            onRenameDone={async () => {
              setRenaming(null);
              if (!draft.trim() || draft.trim() === v.name) return;
              try {
                await basePatch(`/api/bases/${baseId}/views/${v.id}`, { name: draft.trim() });
                await refresh();
              } catch (e) {
                toast((e as Error).message || "Could not rename the view", { tone: "error" });
              }
            }}
            onRenameCancel={() => setRenaming(null)}
            onDelete={async () => {
              if (
                !(await confirm({
                  title: `Delete “${v.name}”?`,
                  description: "Its filters, sorts and layout are deleted with it. Records stay.",
                  confirmLabel: "Delete view",
                }))
              )
                return;
              try {
                const res = await baseDelete<{ schema: never }>(
                  `/api/bases/${baseId}/views/${v.id}`,
                );
                setSchema(res.schema);
                if (v.id === activeViewId) onSelect(views.find((x) => x.id !== v.id)!.id);
              } catch (e) {
                toast((e as Error).message || "Could not delete the view", { tone: "error" });
              }
            }}
            onDuplicate={async () => {
              try {
                const res = await basePost<{ view: BaseView; schema: never }>(
                  `/api/bases/${baseId}/tables/${tableId}/views`,
                  { name: `${v.name} copy`, type: v.type, config: v.config },
                );
                setSchema(res.schema);
                onSelect(res.view.id);
              } catch (e) {
                toast((e as Error).message || "Could not duplicate the view", { tone: "error" });
              }
            }}
            onPatchConfig={async (patch) => {
              try {
                await basePatch(`/api/bases/${baseId}/views/${v.id}`, { config: patch });
                await refresh();
              } catch (e) {
                toast((e as Error).message || "Could not update the view", { tone: "error" });
              }
            }}
            onSelect={() => onSelect(v.id)}
          />
        ))}
      </div>
      {canEdit ? (
        <div className="flex shrink-0 flex-col gap-px border-t border-[var(--border)] p-2">
          <p className="flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-tertiary)]">
            Add a view
          </p>
          {(["grid", "kanban", "gallery", "calendar"] as ViewType[]).map((t) => (
            <button
              key={t}
              type="button"
              disabled={creating !== null}
              aria-busy={creating === t || undefined}
              onClick={() => void create(t)}
              className="easel-hover flex h-[30px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-active)] disabled:pointer-events-none disabled:opacity-60"
            >
              <Icon name={VIEW_META[t].icon} size={15} className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">{VIEW_META[t].label}</span>
              <Plus size={14} aria-hidden className="shrink-0 text-[var(--text-tertiary)]" />
            </button>
          ))}
        </div>
      ) : null}
    </nav>
  );
}

function ViewRow(props: {
  view: BaseView;
  active: boolean;
  canEdit: boolean;
  canDelete: boolean;
  renaming: boolean;
  draft: string;
  setDraft: (s: string) => void;
  onRename: () => void;
  onRenameDone: () => Promise<void>;
  onRenameCancel: () => void;
  onDelete: () => Promise<void>;
  onDuplicate: () => Promise<void>;
  onPatchConfig: (patch: Partial<ViewConfig>) => void;
  onSelect: () => void;
}) {
  const { view } = props;
  const discard = useRef(false);
  if (props.renaming)
    return (
      <Input
        autoFocus
        value={props.draft}
        aria-label="View name"
        maxLength={120}
        onChange={(e) => props.setDraft(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={() => {
          if (discard.current) props.onRenameCancel();
          else void props.onRenameDone();
          discard.current = false;
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") discard.current = true;
          if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
        }}
        className="h-[30px] shrink-0"
      />
    );
  return (
    <div
      className={cn(
        "easel-hover group/view flex h-[30px] shrink-0 items-center rounded-[6px]",
        props.active
          ? "bg-[var(--bg-active)]"
          : "hover:bg-[var(--bg-hover)] has-[[data-state=open]]:bg-[var(--bg-hover)]",
      )}
    >
      <button
        type="button"
        aria-current={props.active ? "true" : undefined}
        onClick={props.onSelect}
        onDoubleClick={() => props.canEdit && props.onRename()}
        className={cn(
          "flex h-full min-w-0 flex-1 items-center gap-2 rounded-[6px] px-2 text-left text-[14px]",
          props.active && "font-medium",
        )}
      >
        <Icon
          name={VIEW_META[view.type].icon}
          size={15}
          className="shrink-0 text-[var(--text-secondary)]"
        />
        <span className="truncate">{view.name}</span>
        {view.config.locked ? (
          <Lock size={14} className="shrink-0 text-[var(--text-tertiary)]" aria-label="Locked" />
        ) : null}
        {view.config.personalFor ? (
          <User size={14} className="shrink-0 text-[var(--text-tertiary)]" aria-label="Personal" />
        ) : null}
      </button>
      {props.canEdit ? (
        <Menu modal={false}>
          <MenuTrigger asChild>
            <button
              type="button"
              aria-label={`${view.name} options`}
              className="easel-hover mr-[3px] flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)] group-hover/view:opacity-100 group-focus-within/view:opacity-100 focus-visible:opacity-100 data-[state=open]:bg-[var(--bg-active)] data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100"
            >
              <MoreHorizontal size={14} />
            </button>
          </MenuTrigger>
          <MenuContent>
            <MenuItem icon={<Pencil size={15} />} onSelect={props.onRename}>
              Rename view
            </MenuItem>
            <MenuItem icon={<Copy size={15} />} onSelect={() => void props.onDuplicate()}>
              Duplicate view
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              icon={<Lock size={15} />}
              onSelect={() => props.onPatchConfig({ locked: !view.config.locked })}
            >
              {view.config.locked ? "Unlock view" : "Lock view"}
            </MenuItem>
            <MenuItem
              icon={view.config.personalFor ? <Users size={15} /> : <User size={15} />}
              onSelect={() =>
                props.onPatchConfig({ personalFor: view.config.personalFor ? null : "me" })
              }
            >
              {view.config.personalFor ? "Make collaborative" : "Make personal"}
            </MenuItem>
            {props.canDelete ? (
              <>
                <MenuSeparator />
                <MenuItem
                  destructive
                  icon={<Trash2 size={15} />}
                  onSelect={() => void props.onDelete()}
                >
                  Delete view
                </MenuItem>
              </>
            ) : null}
          </MenuContent>
        </Menu>
      ) : null}
    </div>
  );
}

const specKey = (s: QuerySpec) => JSON.stringify(s);
const VIEWS_SIDEBAR_KEY = "easel-base-views-sidebar";
/** Marks the history entry that opened a record's panel (set by the base screen's router). */
export const RECORD_ENTRY = "easelRecordEntry";

export function DataTab({
  route,
  onRoute,
  room,
  undo,
}: {
  route: DataRoute;
  /** `replace` swaps the current history entry instead of adding one. */
  onRoute: (r: Partial<DataRoute>, replace?: boolean) => void;
  room: Room<BaseCursor>;
  undo: UndoStack;
}) {
  const {
    baseId,
    fieldsOf,
    table: tableOf,
    viewsOf,
    patchView,
    canEdit,
    dataVersion,
    refresh,
  } = useBase();
  const { toast } = useToast();
  const table = tableOf(route.tableId);
  const views = viewsOf(route.tableId);
  const view = views.find((v) => v.id === route.viewId) ?? views[0];
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState<RowSelection>(emptySelection);
  // The open record lives in the URL: Back closes it, and the link can be shared.
  const openRecord = route.recordId ?? null;
  const routing = useRef({ onRoute, openRecord });
  routing.current = { onRoute, openRecord };
  const setOpenRecord = useCallback((id: number | null) => {
    const { onRoute: to, openRecord: current } = routing.current;
    if (id === null) {
      // Closing undoes the entry that opened the record when that is the one we are on, so
      // Back never reopens a panel that was closed by hand; otherwise it replaces it.
      if (window.history.state?.[RECORD_ENTRY]) window.history.back();
      else to({ recordId: null }, true);
      return;
    }
    // Stepping between records replaces the entry, so Back closes the panel in one go.
    to({ recordId: id }, current !== null);
  }, []);
  // Whether the list of views is showing is this person's choice, kept for every base.
  const [sidebar, setSidebarState] = useState(true);
  useLayoutEffect(() => {
    try {
      if (localStorage.getItem(VIEWS_SIDEBAR_KEY) === "0") setSidebarState(false);
    } catch {
      // Storage can be blocked; the sidebar then simply starts open.
    }
  }, []);
  const setSidebar = (open: boolean) => {
    setSidebarState(open);
    try {
      localStorage.setItem(VIEWS_SIDEBAR_KEY, open ? "1" : "0");
    } catch {
      // Not remembered, which is all that is lost.
    }
  };
  const [importing, setImporting] = useState<"new" | "existing" | null>(null);
  const [querying, setQuerying] = useState(false);
  const editingRef = useRef<{ recordId: number; fieldId: string } | null>(null);
  const config = view?.config ?? {};
  const allFields = fieldsOf(route.tableId);
  const fields = useMemo(() => visibleFields(allFields, table, config), [allFields, table, config]);

  const spec: QuerySpec = useMemo(
    () => ({
      filter: config.filter ?? null,
      sorts: config.sorts ?? [],
      groupBy: view?.type === "grid" ? (config.groupBy ?? null) : null,
      search,
    }),
    [config.filter, config.sorts, config.groupBy, search, view?.type],
  );
  const key = `${route.tableId}:${specKey(spec)}:${dataVersion}`;
  const win = useMemo(() => new RecordWindow(baseId, route.tableId, spec), [key]);
  useEffect(() => {
    void win.load(0);
  }, [win]);
  useSyncExternalStore(win.subscribe, win.getVersion, win.getVersion);
  // A changed filter, sort or search asks for a new window. Until its first page arrives the
  // rows already on screen stay there, dimmed, instead of the view blinking empty on every
  // keystroke in a filter.
  const settled = useRef<{ win: RecordWindow; viewId: string } | null>(null);
  if (win.loaded() || win.error) settled.current = { win, viewId: route.viewId };
  // Only within one view: another view's rows, even dimmed, would be the wrong records.
  const held =
    !win.loaded() &&
    !win.error &&
    settled.current?.viewId === route.viewId &&
    settled.current.win.tableId === route.tableId
      ? settled.current.win
      : null;
  const shown = held ?? win;
  useEffect(() => {
    setSelection(emptySelection());
  }, [route.tableId, route.viewId]);

  // Suggesting mode: the grid's writes become suggestions (./suggestions).
  const suggest = useBaseSuggestions({
    baseId,
    tableId: route.tableId,
    canEdit,
    room,
    refetch: () => win.refetchLoaded(),
  });
  const actions: RecordActions = useMemo(
    () =>
      recordActions({
        baseId,
        tableId: route.tableId,
        win,
        undo,
        notify: (m, tone) => toast(m, { tone: tone === "error" ? "error" : "default" }),
        broadcast: () => {},
        suggest: suggest.writes,
      }),
    [baseId, route.tableId, win, undo, toast, suggest.writes],
  );
  // Inside the views, cells take edits while suggesting (they become suggestions); the
  // structure, views and row order stay with the outer, real permission.
  const override = useMemo(
    () => ({
      canEdit: (canEdit && suggest.mode !== "viewing") || suggest.suggesting,
      suggesting: suggest.suggesting,
      suggestions: suggest.value,
    }),
    [canEdit, suggest.mode, suggest.suggesting, suggest.value],
  );

  // Records the AI describes arrive from the queue, animated in (./ai-live).
  const { user } = useWorkspace();
  useBaseAiLive({ room, baseId, me: user.id, reload: () => win.reload() });
  useBaseAiExpiry(route.tableId, () => win.reload());

  // Changes other people commit arrive as deltas and are applied in place.
  useEffect(() => {
    const fieldMap = new Map(allFields.map((f) => [f.id, f]));
    return room.onData((delta) => {
      if (delta.kind === "schema" || delta.kind === "views") {
        void refresh();
        return;
      }
      if (delta.scope !== route.tableId) return;
      const color =
        room.peers.find((p) => p.user.id === delta.actor?.userId)?.user.color ?? "var(--accent)";
      win.applyRemote(delta, fieldMap, editingRef.current, color);
    });
  }, [room, win, route.tableId, allFields, refresh]);

  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<Partial<ViewConfig>>({});
  const onConfig = useCallback(
    (patch: Partial<ViewConfig>) => {
      if (!view) return;
      if (view.config.locked && patch.locked !== false) {
        toast("This view is locked. Unlock it from the view’s menu to change it.");
        return;
      }
      patchView({ ...view, config: { ...view.config, ...patch } });
      if (!canEdit) return;
      pending.current = { ...pending.current, ...patch };
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        const body = pending.current;
        pending.current = {};
        basePatch(`/api/bases/${baseId}/views/${view.id}`, { config: body }).catch((e: Error) =>
          toast(e.message, { tone: "error" }),
        );
      }, 400);
    },
    [view, patchView, canEdit, baseId, toast],
  );

  const pressButton = useCallback(
    async (record: RecordDTO, field: { id: string; name: string }) => {
      try {
        await basePost(
          `/api/bases/${baseId}/tables/${route.tableId}/records/${record.id}/button/${field.id}`,
        );
        toast(`Ran “${field.name}”`);
        await win.refetchLoaded();
      } catch (e) {
        toast((e as Error).message || `Could not run “${field.name}”`, { tone: "error" });
      }
    },
    [baseId, route.tableId, win, toast],
  );

  if (!table || !view)
    return (
      <EmptyState
        compact
        title="This table no longer exists"
        description="It may have been deleted. Pick another table from the tabs above."
      />
    );

  const rowHeight = ROW_HEIGHTS[config.rowHeight ?? "short"];
  const skeleton =
    view.type === "kanban" ? (
      <BoardSkeleton />
    ) : view.type === "gallery" ? (
      <CardsSkeleton />
    ) : view.type === "calendar" ? (
      <CalendarGridSkeleton />
    ) : (
      <GridSkeleton rowHeight={rowHeight} />
    );
  const stepRecord = (dir: 1 | -1) => {
    if (openRecord === null) return;
    const i = win.indexOf(openRecord);
    const next = i >= 0 ? win.at(i + dir) : undefined;
    if (next) setOpenRecord(next.id);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TableTabs
        active={route.tableId}
        onSelect={(tableId, viewId) =>
          onRoute({ tableId, viewId: viewId ?? viewsOf(tableId)[0]?.id, recordId: null })
        }
        onImport={() => setImporting("new")}
      />
      <div className="flex min-h-0 flex-1">
        {sidebar ? (
          <ViewSidebar
            tableId={route.tableId}
            activeViewId={view.id}
            onSelect={(viewId) => onRoute({ viewId })}
            onCollapse={() => setSidebar(false)}
          />
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col">
          <Toolbar
            table={table}
            fields={allFields}
            config={config}
            onConfig={onConfig}
            search={search}
            onSearch={setSearch}
            canEdit={canEdit}
            viewType={view.type}
            exportHref={`/api/bases/${baseId}/tables/${route.tableId}/export.csv?viewId=${view.id}`}
            onImport={() => setImporting("existing")}
            onQuery={() => setQuerying(true)}
            trailing={
              <BaseOverride patch={override}>
                <BaseSuggestionsButton tableId={route.tableId} />
              </BaseOverride>
            }
            leading={
              <>
                {!sidebar ? (
                  <Tooltip label="Show views">
                    <Button
                      size="icon"
                      variant="subtle"
                      className="hidden md:flex"
                      aria-label="Show views"
                      onClick={() => setSidebar(true)}
                    >
                      <PanelLeft size={15} />
                    </Button>
                  </Tooltip>
                ) : null}
                <Menu modal={false}>
                  <MenuTrigger asChild>
                    <button
                      type="button"
                      aria-label={`View: ${view.name}`}
                      // The sidebar already names the open view; the switcher is for when it is
                      // hidden, which it always is on a phone.
                      className={cn(
                        "easel-hover mr-1 flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] px-2 text-[13px] font-medium hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] data-[state=open]:bg-[var(--bg-hover)]",
                        sidebar && "md:hidden",
                      )}
                    >
                      <Icon
                        name={VIEW_META[view.type].icon}
                        size={15}
                        className="shrink-0 text-[var(--text-secondary)]"
                      />
                      <span className="max-w-[160px] truncate">{view.name}</span>
                      <ChevronDown
                        size={14}
                        aria-hidden
                        className="shrink-0 text-[var(--text-tertiary)]"
                      />
                    </button>
                  </MenuTrigger>
                  <MenuContent className="w-[220px]">
                    <MenuLabel>Views</MenuLabel>
                    <MenuRadioGroup value={view.id} onValueChange={(id) => onRoute({ viewId: id })}>
                      {views.map((v) => (
                        <MenuRadioItem
                          key={v.id}
                          value={v.id}
                          icon={<Icon name={VIEW_META[v.type].icon} size={15} />}
                        >
                          {v.name}
                        </MenuRadioItem>
                      ))}
                    </MenuRadioGroup>
                  </MenuContent>
                </Menu>
              </>
            }
          />
          <BaseOverride patch={override}>
            <div className="flex min-h-0 flex-1">
              <RevealOnReady
                ready={shown.loaded() || !!win.error}
                skeleton={skeleton}
                className="flex min-h-0 min-w-0 flex-1 flex-col [&>.easel-reveal-content]:flex [&>.easel-reveal-content]:min-h-0 [&>.easel-reveal-content]:flex-1 [&>.easel-reveal-content]:flex-col"
              >
                <div
                  key={view.id}
                  aria-busy={held ? true : undefined}
                  className={cn(
                    "easel-view-enter flex min-h-0 flex-1 flex-col transition-opacity duration-[var(--dur-fade)]",
                    // Only once the wait is long enough to notice, so a fast answer never dims.
                    held && "pointer-events-none opacity-60 delay-150",
                  )}
                >
                  {view.type === "grid" ? (
                    <Grid
                      tableId={route.tableId}
                      viewId={view.id}
                      table={table}
                      fields={fields}
                      allFields={allFields}
                      config={config}
                      onConfig={onConfig}
                      win={shown}
                      actions={actions}
                      selection={selection}
                      onSelection={setSelection}
                      onOpenRecord={setOpenRecord}
                      onPressButton={pressButton}
                      room={room}
                      editingRef={editingRef}
                    />
                  ) : view.type === "kanban" ? (
                    <KanbanView
                      table={table}
                      fields={allFields}
                      config={config}
                      onConfig={onConfig}
                      win={win}
                      actions={actions}
                      onOpenRecord={setOpenRecord}
                    />
                  ) : view.type === "gallery" ? (
                    <GalleryView
                      table={table}
                      fields={allFields}
                      config={config}
                      win={shown}
                      actions={actions}
                      onOpenRecord={setOpenRecord}
                    />
                  ) : (
                    <CalendarView
                      table={table}
                      fields={allFields}
                      config={config}
                      onConfig={onConfig}
                      spec={spec}
                      actions={actions}
                      onOpenRecord={setOpenRecord}
                    />
                  )}
                </div>
              </RevealOnReady>
              {openRecord !== null ? (
                <RecordPanel
                  key={openRecord}
                  tableId={route.tableId}
                  recordId={openRecord}
                  loaded={win.get(openRecord)}
                  link={`/${baseId}?at=${dataPath({ ...route, viewId: view.id })}`}
                  onClose={() => setOpenRecord(null)}
                  onStep={view.type === "grid" ? stepRecord : undefined}
                  onWrite={async (id, cells) => {
                    await actions.setCells([{ id, cells }]);
                  }}
                  onDelete={async (record) => {
                    await actions.remove({ ids: [record.id] }, [record]);
                    if (suggest.suggesting) return;
                    // Replaces the entry: Back should not reopen a record that is gone.
                    onRoute({ recordId: null }, true);
                    await win.reload();
                    toast("Deleted 1 record", {
                      action: { label: "Undo", onClick: () => void actions.undoLast() },
                    });
                  }}
                />
              ) : null}
            </div>
          </BaseOverride>
        </div>
      </div>
      {querying ? (
        <QueryDialog
          tableId={route.tableId}
          filter={config.filter ?? null}
          onClose={() => setQuerying(false)}
        />
      ) : null}
      {importing ? (
        <ImportDialog
          mode={importing}
          tableId={importing === "existing" ? route.tableId : null}
          onClose={() => setImporting(null)}
          onDone={(tableId) => {
            setImporting(null);
            if (tableId && tableId !== route.tableId)
              onRoute({ tableId, viewId: viewsOf(tableId)[0]?.id, recordId: null });
            else void win.reload();
          }}
        />
      ) : null}
    </div>
  );
}
