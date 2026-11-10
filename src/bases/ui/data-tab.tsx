"use client";

import { cn } from "@/lib/cn";
import { apiPatch, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Icon } from "@/ui/icon";
import {
  ChevronDown,
  Lock,
  MoreHorizontal,
  PanelLeft,
  Pencil,
  Plus,
  Trash2,
  Upload,
  User,
} from "@/ui/icons";
import { Input } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { RevealOnReady } from "@/ui/reveal";
import { useToast } from "@/ui/toast";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { BaseCursor, Room } from "../collab";
import type { BaseView, RecordDTO, ViewConfig, ViewType } from "../types";
import { ROW_HEIGHTS } from "../types";
import { baseDelete, basePatch, basePost } from "./api";
import { useBase } from "./context";
import { Grid, type RowSelection, emptySelection } from "./grid/grid";
import { visibleFields } from "./grid/layout";
import { ImportDialog } from "./import-dialog";
import { VIEW_META } from "./meta";
import { type RecordActions, type UndoStack, recordActions } from "./mutations";
import { RecordPanel } from "./record-panel";
import { type QuerySpec, RecordWindow } from "./records";
import { BoardSkeleton, CalendarGridSkeleton, CardsSkeleton, GridSkeleton } from "./skeletons";
import { Toolbar } from "./toolbar";
import { CalendarView } from "./views/calendar";
import { GalleryView } from "./views/gallery";
import { KanbanView } from "./views/kanban";

export type DataRoute = { tableId: string; viewId: string };

function TableTabs({
  active,
  onSelect,
  onImport,
}: { active: string; onSelect: (tableId: string, viewId?: string) => void; onImport: () => void }) {
  const { bundle, baseId, canManage, setSchema } = useBase();
  const { toast } = useToast();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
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
      toast((e as Error).message, { tone: "error" });
    }
  };
  const rename = async (id: string) => {
    setRenaming(null);
    if (!draft.trim()) return;
    try {
      const res = await apiPatch<{ schema: never }>(`/api/bases/${baseId}/tables/${id}`, {
        name: draft.trim(),
      });
      setSchema(res.schema);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };
  const remove = async (id: string) => {
    try {
      const body = await baseDelete<{ schema: never }>(`/api/bases/${baseId}/tables/${id}`);
      setSchema(body.schema);
      const next = tables.find((t) => t.id !== id);
      if (next) onSelect(next.id);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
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
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => void rename(t.id)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void rename(t.id);
              if (e.key === "Escape") setRenaming(null);
            }}
            className="mb-1 h-7 w-[160px]"
          />
        ) : (
          <div key={t.id} className="group/tab relative flex shrink-0 items-center">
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
                "easel-hover relative flex h-9 items-center gap-1.5 rounded-t-[8px] px-3 text-[14px]",
                t.id === active
                  ? "font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
              )}
            >
              {t.name}
              {t.id === active ? (
                <span className="absolute inset-x-2 -bottom-px h-[2px] rounded-full bg-[var(--text-primary)]" />
              ) : null}
            </button>
            {canManage && t.id === active ? (
              <Menu modal={false}>
                <MenuTrigger asChild>
                  <button
                    type="button"
                    aria-label={`${t.name} options`}
                    className="easel-hover -ml-1.5 mb-0.5 rounded-[6px] p-0.5 text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
                  >
                    <ChevronDown size={13} />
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
                    <MenuItem
                      destructive
                      icon={<Trash2 size={15} />}
                      onSelect={() => void remove(t.id)}
                    >
                      Delete table
                    </MenuItem>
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
              className="easel-hover mb-1 ml-1 flex h-7 shrink-0 items-center gap-1 rounded-[8px] px-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <Plus size={14} /> Add or import
            </button>
          </MenuTrigger>
          <MenuContent className="w-[240px]">
            <MenuItem icon={<Plus size={15} />} onSelect={() => void create()}>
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
  const views = viewsOf(tableId);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const create = async (type: ViewType) => {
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
      toast((e as Error).message, { tone: "error" });
    }
  };
  return (
    <nav
      className="hidden w-[220px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--bg-sidebar)] md:flex"
      aria-label="Views"
    >
      <div className="flex h-11 items-center justify-between px-3">
        <span className="text-[12px] font-medium text-[var(--text-tertiary)]">Views</span>
        <Button size="iconSm" variant="subtle" aria-label="Hide views" onClick={onCollapse}>
          <PanelLeft size={14} />
        </Button>
      </div>
      <div className="easel-scroll flex-1 overflow-y-auto px-2">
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
                toast((e as Error).message, { tone: "error" });
              }
            }}
            onDelete={async () => {
              try {
                const res = await baseDelete<{ schema: never }>(
                  `/api/bases/${baseId}/views/${v.id}`,
                );
                setSchema(res.schema);
                if (v.id === activeViewId) onSelect(views.find((x) => x.id !== v.id)!.id);
              } catch (e) {
                toast((e as Error).message, { tone: "error" });
              }
            }}
            onDuplicate={async () => {
              const res = await basePost<{ view: BaseView; schema: never }>(
                `/api/bases/${baseId}/tables/${tableId}/views`,
                { name: `${v.name} copy`, type: v.type, config: v.config },
              );
              setSchema(res.schema);
              onSelect(res.view.id);
            }}
            onPatchConfig={async (patch) => {
              try {
                await basePatch(`/api/bases/${baseId}/views/${v.id}`, { config: patch });
                await refresh();
              } catch (e) {
                toast((e as Error).message, { tone: "error" });
              }
            }}
            onSelect={() => onSelect(v.id)}
          />
        ))}
      </div>
      {canEdit ? (
        <div className="border-t border-[var(--border)] p-2">
          <p className="px-2 pb-1 text-[12px] font-medium text-[var(--text-tertiary)]">Create</p>
          {(["grid", "kanban", "gallery", "calendar"] as ViewType[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => void create(t)}
              className="easel-hover flex h-[30px] w-full items-center gap-2 rounded-[8px] px-2 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <Icon name={VIEW_META[t].icon} size={15} />
              {VIEW_META[t].label}
              <Plus size={13} className="ml-auto text-[var(--text-tertiary)]" />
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
  onDelete: () => Promise<void>;
  onDuplicate: () => Promise<void>;
  onPatchConfig: (patch: Partial<ViewConfig>) => void;
  onSelect: () => void;
}) {
  const { view } = props;
  if (props.renaming)
    return (
      <Input
        autoFocus
        value={props.draft}
        onChange={(e) => props.setDraft(e.target.value)}
        onBlur={() => void props.onRenameDone()}
        onKeyDown={(e) => e.key === "Enter" && void props.onRenameDone()}
        className="my-0.5 h-[30px]"
      />
    );
  return (
    <div
      className={cn(
        "group/view flex h-[30px] items-center rounded-[8px]",
        props.active ? "bg-[var(--bg-active)]" : "hover:bg-[var(--bg-hover)]",
      )}
    >
      <button
        type="button"
        onClick={props.onSelect}
        onDoubleClick={() => props.canEdit && props.onRename()}
        className="flex min-w-0 flex-1 items-center gap-2 px-2 text-left text-[14px]"
      >
        <Icon
          name={VIEW_META[view.type].icon}
          size={15}
          className="shrink-0 text-[var(--text-secondary)]"
        />
        <span className="truncate">{view.name}</span>
        {view.config.locked ? (
          <Lock size={12} className="shrink-0 text-[var(--text-tertiary)]" aria-label="Locked" />
        ) : null}
        {view.config.personalFor ? (
          <User size={12} className="shrink-0 text-[var(--text-tertiary)]" aria-label="Personal" />
        ) : null}
      </button>
      {props.canEdit ? (
        <Menu modal={false}>
          <MenuTrigger asChild>
            <button
              type="button"
              aria-label={`${view.name} options`}
              className="mr-1 rounded-[6px] p-0.5 text-[var(--text-tertiary)] opacity-0 hover:bg-[var(--bg-active)] group-hover/view:opacity-100 data-[state=open]:opacity-100"
            >
              <MoreHorizontal size={14} />
            </button>
          </MenuTrigger>
          <MenuContent>
            <MenuItem icon={<Pencil size={15} />} onSelect={props.onRename}>
              Rename view
            </MenuItem>
            <MenuItem onSelect={() => void props.onDuplicate()}>Duplicate view</MenuItem>
            <MenuItem
              icon={<Lock size={15} />}
              onSelect={() => props.onPatchConfig({ locked: !view.config.locked })}
            >
              {view.config.locked ? "Unlock view" : "Lock view"}
            </MenuItem>
            <MenuItem
              icon={<User size={15} />}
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

export function DataTab({
  route,
  onRoute,
  room,
  undo,
}: {
  route: DataRoute;
  onRoute: (r: Partial<DataRoute>) => void;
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
  const [openRecord, setOpenRecord] = useState<number | null>(null);
  const [sidebar, setSidebar] = useState(true);
  const [importing, setImporting] = useState<"new" | "existing" | null>(null);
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
  useEffect(() => {
    setSelection(emptySelection());
  }, [route.tableId, route.viewId]);

  const actions: RecordActions = useMemo(
    () =>
      recordActions({
        baseId,
        tableId: route.tableId,
        win,
        undo,
        notify: (m, tone) => toast(m, { tone: tone === "error" ? "error" : "default" }),
        broadcast: () => {},
      }),
    [baseId, route.tableId, win, undo, toast],
  );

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
        toast("This view is locked. Unlock it from the view's menu to change it.");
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
        toast((e as Error).message, { tone: "error" });
      }
    },
    [baseId, route.tableId, win, toast],
  );

  if (!table || !view)
    return (
      <div className="p-8 text-[14px] text-[var(--text-tertiary)]">
        This table no longer exists.
      </div>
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
          onRoute({ tableId, viewId: viewId ?? viewsOf(tableId)[0]?.id })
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
          <div className="flex items-center">
            {!sidebar ? (
              <Button
                size="iconSm"
                variant="subtle"
                className="ml-2"
                aria-label="Show views"
                onClick={() => setSidebar(true)}
              >
                <PanelLeft size={14} />
              </Button>
            ) : null}
            <Menu modal={false}>
              <MenuTrigger asChild>
                <button
                  type="button"
                  className="easel-hover ml-2 flex h-7 shrink-0 items-center gap-1.5 rounded-[8px] px-2 text-[13px] font-medium hover:bg-[var(--bg-hover)]"
                >
                  <Icon name={VIEW_META[view.type].icon} size={15} />
                  {view.name}
                  <ChevronDown size={12} className="text-[var(--text-tertiary)]" />
                </button>
              </MenuTrigger>
              <MenuContent>
                <MenuLabel>Views</MenuLabel>
                {views.map((v) => (
                  <MenuItem
                    key={v.id}
                    icon={<Icon name={VIEW_META[v.type].icon} size={15} />}
                    onSelect={() => onRoute({ viewId: v.id })}
                  >
                    {v.name}
                  </MenuItem>
                ))}
              </MenuContent>
            </Menu>
            <div className="min-w-0 flex-1">
              <Toolbar
                table={table}
                fields={allFields}
                config={config}
                onConfig={onConfig}
                search={search}
                onSearch={setSearch}
                canEdit={canEdit}
                showGridTools={view.type === "grid"}
                exportHref={`/api/bases/${baseId}/tables/${route.tableId}/export.csv?viewId=${view.id}`}
                onImport={() => setImporting("existing")}
              />
            </div>
          </div>
          <div className="flex min-h-0 flex-1">
            <RevealOnReady
              ready={win.loaded() || !!win.error}
              skeleton={skeleton}
              className="flex min-h-0 min-w-0 flex-1 flex-col [&>.easel-reveal-content]:flex [&>.easel-reveal-content]:min-h-0 [&>.easel-reveal-content]:flex-1 [&>.easel-reveal-content]:flex-col"
            >
              <div key={view.id} className="easel-view-enter flex min-h-0 flex-1 flex-col">
                {view.type === "grid" ? (
                  <Grid
                    tableId={route.tableId}
                    viewId={view.id}
                    table={table}
                    fields={fields}
                    allFields={allFields}
                    config={config}
                    onConfig={onConfig}
                    win={win}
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
                    onConfig={onConfig}
                    win={win}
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
                onClose={() => setOpenRecord(null)}
                onStep={view.type === "grid" ? stepRecord : undefined}
                onWrite={async (id, cells) => {
                  await actions.setCells([{ id, cells }]);
                }}
                onDelete={async (record) => {
                  await actions.remove({ ids: [record.id] }, [record]);
                  setOpenRecord(null);
                  await win.reload();
                  toast("Deleted 1 record", {
                    action: { label: "Undo", onClick: () => void actions.undoLast() },
                  });
                }}
              />
            ) : null}
          </div>
        </div>
      </div>
      {importing ? (
        <ImportDialog
          mode={importing}
          tableId={importing === "existing" ? route.tableId : null}
          onClose={() => setImporting(null)}
          onDone={(tableId) => {
            setImporting(null);
            if (tableId && tableId !== route.tableId)
              onRoute({ tableId, viewId: viewsOf(tableId)[0]?.id });
            else void win.reload();
          }}
        />
      ) : null}
    </div>
  );
}
