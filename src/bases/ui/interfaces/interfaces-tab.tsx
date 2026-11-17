"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiGet } from "@/lib/fetcher";
import { newId } from "@/lib/ids";
import { scrollBehavior } from "@/lib/motion";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/ui/context-menu";
import { IconPicker } from "@/ui/emoji-picker";
import { EmptyState } from "@/ui/empty-state";
import { Icon } from "@/ui/icon";
import {
  AppWindow,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  ChevronLeft,
  ChevronsUpDown,
  Copy,
  Eye,
  EyeOff,
  FileText,
  LayoutDashboard,
  Menu as MenuIcon,
  MoreHorizontal,
  Pencil,
  Plus,
  Settings2,
  Trash2,
  Type,
} from "@/ui/icons";
import { Input } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { RevealOnReady } from "@/ui/reveal";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { singular } from "../../app-starters";
import {
  type AppDTO,
  type PublicElement,
  buildAppDef,
  describePages,
  elementDefaults,
  openersOf,
  pageTableId,
  tableDefaults,
} from "../../apps";
import type { AutomationDTO } from "../../automations";
import type { BaseCursor, Room } from "../../collab";
import { FORM_FIELD_TYPES, type FormDTO } from "../../forms";
import {
  type ElementType,
  GRID_COLUMNS,
  type InterfaceDTO,
  type InterfaceElement,
  type InterfaceLayout,
  PAGE_RECORD,
  compact,
  firstFit,
} from "../../interfaces";
import { operatorKind } from "../../operators";
import { baseDelete, basePatch, basePost } from "../api";
import {
  ELEMENT_META,
  ElementSettings,
  PageSettings,
  type SettingsHelpers,
  TITLED,
} from "../apps/element-settings";
import {
  CARD_TYPES,
  ElementBody,
  GRID_GAP,
  GRID_ROW,
  PageScope,
  type Runtime,
  RuntimeProvider,
  createApi,
} from "../apps/elements";
import { NewAppDialog } from "../apps/new-app-dialog";
import { PublishControl, StatusDot, appStatus } from "../apps/publish";
import { AppIcon } from "../apps/runtime";
import { useBase } from "../context";

const ROW = GRID_ROW;
const GAP = GRID_GAP;

type PageKind = "blank" | "dashboard" | "list_detail" | "record";

const byPosition = (a: { position: number }, b: { position: number }) => a.position - b.position;

/**
 * The Apps tab of a base. An app is a group of pages with its own navigation; the list on the
 * left is that navigation, the canvas is one page, and Publish puts the whole app at its own
 * address. Everyone who can open the base sees the draft here.
 */
export function InterfacesTab({
  selected,
  onSelect,
  room,
}: { selected: string | null; onSelect: (id: string | null) => void; room: Room<BaseCursor> }) {
  const { baseId, canManage, bundle, fieldsOf, dataVersion } = useBase();
  const { toast } = useToast();
  const confirm = useConfirm();
  const [apps, setApps] = useState<AppDTO[] | null>(null);
  const [pages, setPages] = useState<InterfaceDTO[]>([]);
  const [automations, setAutomations] = useState<AutomationDTO[]>([]);
  const [forms, setForms] = useState<FormDTO[]>([]);
  const [version, setVersion] = useState(0);
  const [records, setRecords] = useState<Record<string, number>>({});
  const [newApp, setNewApp] = useState(false);
  const [lastApp, setLastApp] = useState<string | null>(null);
  const fail = useCallback(
    (e: unknown) => toast((e as Error).message || "That did not work", { tone: "error" }),
    [toast],
  );

  useEffect(() => {
    apiGet<{ apps: AppDTO[]; pages: InterfaceDTO[] }>(`/api/bases/${baseId}/apps`)
      .then((r) => {
        setApps(r.apps);
        setPages(r.pages);
      })
      .catch(() => setApps([]));
    apiGet<{ automations: AutomationDTO[] }>(`/api/bases/${baseId}/automations`)
      .then((r) => setAutomations(r.automations))
      .catch(() => {});
    apiGet<{ forms: FormDTO[] }>(`/api/bases/${baseId}/forms`)
      .then((r) => setForms(r.forms))
      .catch(() => {});
  }, [baseId, dataVersion]);
  // Data others change refreshes every element, at most a few times a second.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    return room.onData(() => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        setVersion((v) => v + 1);
      }, 500);
    });
  }, [room]);

  const chosenPage = pages.find((p) => p.id === selected);
  const chosenApp = selected?.startsWith("app-") ? selected.slice(4) : null;
  const app =
    apps?.find((a) => a.id === (chosenPage?.appId ?? chosenApp ?? lastApp)) ?? apps?.[0] ?? null;
  const appPages = useMemo(
    () => pages.filter((p) => p.appId === app?.id).sort(byPosition),
    [pages, app?.id],
  );
  const current =
    chosenPage ??
    (selected && !chosenApp
      ? undefined
      : (appPages.find((p) => !p.layout.recordTableId) ?? appPages[0]));
  const listOnPhone = !chosenPage;
  useEffect(() => {
    if (app) setLastApp(app.id);
  }, [app]);

  const patchApp = (next: AppDTO) =>
    setApps((list) => (list ?? []).map((a) => (a.id === next.id ? next : a)));
  const statusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Asks the server whether the draft now differs from what is published. */
  const refreshStatus = useCallback(
    (appId: string) => {
      if (statusTimer.current) clearTimeout(statusTimer.current);
      statusTimer.current = setTimeout(() => {
        apiGet<{ app: AppDTO }>(`/api/bases/${baseId}/apps/${appId}`)
          .then((r) => setApps((list) => (list ?? []).map((a) => (a.id === appId ? r.app : a))))
          .catch(() => {});
      }, 400);
    },
    [baseId],
  );

  const createForm = useCallback(
    async (tableId: string) => {
      try {
        const res = await basePost<{ form: FormDTO }>(`/api/bases/${baseId}/forms`, { tableId });
        setForms((f) => [...f, res.form]);
        return res.form;
      } catch (e) {
        fail(e);
        return null;
      }
    },
    [baseId, fail],
  );

  const createPage = async (kind: PageKind, tableId?: string) => {
    if (!app) return null;
    const table = bundle.tables.find((t) => t.id === tableId) ?? dominantTable();
    const fields = table ? fieldsOf(table.id) : [];
    const name =
      kind === "record" && table
        ? `${singular(table.name)} details`
        : {
            blank: "Untitled page",
            dashboard: "Dashboard",
            list_detail: "List and detail",
            record: "Record",
          }[kind];
    try {
      const res = await basePost<{ interface: InterfaceDTO }>(`/api/bases/${baseId}/interfaces`, {
        appId: app.id,
        name,
        layout: pageStarter(kind, table?.id ?? null, fields, bundle),
      });
      setPages((p) => [...p, res.interface]);
      refreshStatus(app.id);
      return res.interface;
    } catch (e) {
      fail(e);
      return null;
    }
  };
  /** The table most of this app is about, for pages started without naming one. */
  const dominantTable = () => {
    for (const p of appPages) {
      const id =
        p.layout.recordTableId ?? p.layout.elements.find((e) => e.config?.tableId)?.config.tableId;
      const found = bundle.tables.find((t) => t.id === id);
      if (found) return found;
    }
    return [...bundle.tables].sort(byPosition)[0];
  };

  const helpers: SettingsHelpers = {
    createForm,
    createRecordPage: async (tableId) => (await createPage("record", tableId))?.id ?? null,
    createAutomation: async (tableId, name) => {
      try {
        const res = await basePost<{ automation: AutomationDTO }>(
          `/api/bases/${baseId}/automations`,
          { name, enabled: true, trigger: { type: "button", tableId }, steps: [] },
        );
        setAutomations((a) => [...a, res.automation]);
        toast("Automation created. Add its steps in Automations.");
        return res.automation;
      } catch (e) {
        fail(e);
        return null;
      }
    },
    hrefFor: (tab, id) => `/${baseId}?at=${tab}/${id}`,
  };

  const movePage = async (page: InterfaceDTO, delta: -1 | 1) => {
    if (!app) return;
    const order = appPages.map((p) => p.id);
    const i = order.indexOf(page.id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j]!, order[i]!];
    setPages((list) =>
      list.map((p) => (order.includes(p.id) ? { ...p, position: order.indexOf(p.id) + 1 } : p)),
    );
    try {
      patchApp(
        (
          await basePatch<{ app: AppDTO }>(`/api/bases/${baseId}/apps/${app.id}`, {
            pageOrder: order,
          })
        ).app,
      );
    } catch (e) {
      fail(e);
    }
  };
  const patchPage = async (
    page: InterfaceDTO,
    patch: { name?: string; layout?: InterfaceLayout },
  ) => {
    try {
      const res = await basePatch<{ interface: InterfaceDTO }>(
        `/api/bases/${baseId}/interfaces/${page.id}`,
        patch,
      );
      setPages((list) => list.map((p) => (p.id === page.id ? res.interface : p)));
      if (page.appId) refreshStatus(page.appId);
    } catch (e) {
      fail(e);
    }
  };
  const duplicatePage = async (page: InterfaceDTO) => {
    try {
      const res = await basePost<{ interface: InterfaceDTO }>(`/api/bases/${baseId}/interfaces`, {
        appId: page.appId,
        name: `${page.name} copy`,
        layout: page.layout,
      });
      setPages((list) => [...list, res.interface]);
      if (page.appId) refreshStatus(page.appId);
      onSelect(res.interface.id);
    } catch (e) {
      fail(e);
    }
  };
  const deletePage = async (page: InterfaceDTO) => {
    if (
      !(await confirm({
        title: `Delete “${page.name || "Untitled page"}”?`,
        description: "Its elements and layout are deleted with it. The data stays in the base.",
        confirmLabel: "Delete page",
      }))
    )
      return;
    try {
      await baseDelete(`/api/bases/${baseId}/interfaces/${page.id}`);
      setPages((list) => list.filter((p) => p.id !== page.id));
      if (page.appId) refreshStatus(page.appId);
      if (current?.id === page.id) onSelect(app ? `app-${app.id}` : null);
    } catch (e) {
      fail(e);
    }
  };
  const deleteApp = async (target: AppDTO) => {
    if (
      !(await confirm({
        title: `Delete “${target.name}”?`,
        description: target.publishedAt
          ? "Its pages are deleted and its link stops working. The data stays in the base."
          : "Its pages are deleted with it. The data stays in the base.",
        confirmLabel: "Delete app",
      }))
    )
      return;
    try {
      await baseDelete(`/api/bases/${baseId}/apps/${target.id}`);
      setApps((list) => (list ?? []).filter((a) => a.id !== target.id));
      setPages((list) => list.filter((p) => p.appId !== target.id));
      setLastApp(null);
      onSelect(null);
    } catch (e) {
      fail(e);
    }
  };

  const newPageMenu = (trigger: React.ReactNode) => (
    <Menu modal={false}>
      <Tooltip label="New page">
        <MenuTrigger asChild>{trigger}</MenuTrigger>
      </Tooltip>
      <MenuContent className="w-[270px]">
        <MenuItem
          icon={<Plus size={15} />}
          onSelect={async () => {
            const page = await createPage("blank");
            if (page) onSelect(page.id);
          }}
        >
          Blank page
        </MenuItem>
        <MenuSeparator />
        <MenuLabel>Start from</MenuLabel>
        <MenuItem
          icon={<LayoutDashboard size={15} />}
          description="Numbers, charts and a list"
          onSelect={async () => {
            const page = await createPage("dashboard");
            if (page) onSelect(page.id);
          }}
        >
          Dashboard
        </MenuItem>
        <MenuItem
          icon={<Icon name="PanelRight" size={15} />}
          description="A list beside the selected record"
          onSelect={async () => {
            const page = await createPage("list_detail");
            if (page) onSelect(page.id);
          }}
        >
          List and detail
        </MenuItem>
        <MenuSeparator />
        <MenuLabel>Record page for</MenuLabel>
        {[...bundle.tables].sort(byPosition).map((t) => (
          <MenuItem
            key={t.id}
            icon={<FileText size={15} />}
            onSelect={async () => {
              const page = await createPage("record", t.id);
              if (page) onSelect(page.id);
            }}
          >
            {t.name}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );

  const status = app ? appStatus(app) : null;
  return (
    <div className="flex min-h-0 flex-1">
      <nav
        // On a phone the list and the open item take turns: the list until something is
        // chosen, then the item with a way back.
        className={cn(
          "flex w-full shrink-0 flex-col border-[var(--border)] bg-[var(--bg-sidebar)] md:w-[240px] md:border-r",
          !listOnPhone && "max-md:hidden",
          apps && !apps.length && "hidden",
        )}
        aria-label="App pages"
      >
        <div className="flex h-12 shrink-0 items-center gap-1 px-2">
          <Menu modal={false}>
            <MenuTrigger asChild>
              <button
                type="button"
                aria-label="Switch app"
                className="easel-hover flex h-8 min-w-0 flex-1 items-center gap-2 rounded-[6px] px-1.5 text-left hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]"
              >
                {app ? <AppIcon icon={app.icon} size={20} /> : <Skeleton className="h-5 w-5" />}
                <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">
                  {app?.name ?? ""}
                </span>
                <ChevronsUpDown
                  size={14}
                  aria-hidden
                  className="shrink-0 text-[var(--text-tertiary)]"
                />
              </button>
            </MenuTrigger>
            <MenuContent className="w-[260px]">
              <MenuLabel>Apps</MenuLabel>
              {(apps ?? []).map((a) => (
                <MenuItem
                  key={a.id}
                  icon={<AppIcon icon={a.icon} size={16} />}
                  onSelect={() => onSelect(`app-${a.id}`)}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="min-w-0 flex-1 truncate">{a.name}</span>
                    <StatusDot tone={appStatus(a).tone} />
                  </span>
                </MenuItem>
              ))}
              {canManage ? (
                <>
                  <MenuSeparator />
                  <MenuItem icon={<Plus size={15} />} onSelect={() => setNewApp(true)}>
                    New app
                  </MenuItem>
                </>
              ) : null}
            </MenuContent>
          </Menu>
          {canManage && app ? (
            <AppOptions
              app={app}
              onChange={patchApp}
              onDelete={() => void deleteApp(app)}
              onError={fail}
            />
          ) : null}
        </div>
        <div className="flex h-8 shrink-0 items-center justify-between pl-4 pr-2">
          <span className="text-[12px] font-medium text-[var(--text-tertiary)]">Pages</span>
          {canManage && app
            ? newPageMenu(
                <Button
                  size="iconSm"
                  variant="subtle"
                  aria-label="New page"
                  className="data-[state=open]:bg-[var(--bg-hover)]"
                >
                  <Plus size={14} aria-hidden />
                </Button>,
              )
            : null}
        </div>
        <div className="easel-scroll flex-1 overflow-y-auto px-2 pb-2">
          {apps === null
            ? [0, 1].map((i) => <Skeleton key={i} className="mb-2 h-[30px] w-full" radius={8} />)
            : appPages.map((p, i) => {
                const record = !!p.layout.recordTableId;
                const quiet = record || !!p.layout.hidden;
                return (
                  <div key={p.id} className="group/page relative">
                    <button
                      type="button"
                      onClick={() => onSelect(p.id)}
                      aria-current={current?.id === p.id ? "page" : undefined}
                      className={cn(
                        "easel-hover flex h-[30px] w-full min-w-0 items-center gap-2 rounded-[6px] pl-2 pr-8 text-left text-[14px]",
                        current?.id === p.id
                          ? "bg-[var(--bg-active)]"
                          : "hover:bg-[var(--bg-hover)]",
                      )}
                    >
                      {record ? (
                        <FileText
                          size={15}
                          aria-hidden
                          className="shrink-0 text-[var(--text-tertiary)]"
                        />
                      ) : (
                        <LayoutDashboard
                          size={15}
                          aria-hidden
                          className="shrink-0 text-[var(--text-secondary)]"
                        />
                      )}
                      <span
                        className={cn("min-w-0 truncate", quiet && "text-[var(--text-secondary)]")}
                      >
                        {p.name}
                      </span>
                      {quiet ? (
                        <span className="ml-auto shrink-0 text-[11px] text-[var(--text-tertiary)] group-hover/page:opacity-0">
                          {record ? "Record" : "Hidden"}
                        </span>
                      ) : null}
                    </button>
                    {canManage ? (
                      <Menu modal={false}>
                        <MenuTrigger asChild>
                          <button
                            type="button"
                            aria-label={`Options for ${p.name}`}
                            className="easel-hover absolute right-1 top-1 flex h-[22px] w-[22px] items-center justify-center rounded-[4px] text-[var(--text-tertiary)] opacity-0 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:opacity-100 group-hover/page:opacity-100 data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100"
                          >
                            <MoreHorizontal size={14} aria-hidden />
                          </button>
                        </MenuTrigger>
                        <MenuContent align="start" className="w-[210px]">
                          <MenuItem
                            icon={<Copy size={15} />}
                            onSelect={() => void duplicatePage(p)}
                          >
                            Duplicate
                          </MenuItem>
                          <MenuItem
                            icon={<ArrowUp size={15} />}
                            disabled={i === 0}
                            onSelect={() => void movePage(p, -1)}
                          >
                            Move up
                          </MenuItem>
                          <MenuItem
                            icon={<ArrowDown size={15} />}
                            disabled={i === appPages.length - 1}
                            onSelect={() => void movePage(p, 1)}
                          >
                            Move down
                          </MenuItem>
                          {!record ? (
                            <MenuItem
                              icon={p.layout.hidden ? <Eye size={15} /> : <EyeOff size={15} />}
                              onSelect={() =>
                                void patchPage(p, {
                                  layout: { ...p.layout, hidden: !p.layout.hidden },
                                })
                              }
                            >
                              {p.layout.hidden ? "Show in navigation" : "Hide from navigation"}
                            </MenuItem>
                          ) : null}
                          <MenuSeparator />
                          <MenuItem
                            destructive
                            icon={<Trash2 size={15} />}
                            onSelect={() => void deletePage(p)}
                          >
                            Delete page
                          </MenuItem>
                        </MenuContent>
                      </Menu>
                    ) : null}
                  </div>
                );
              })}
        </div>
        {status ? (
          <div className="flex h-9 shrink-0 items-center gap-2 border-t border-[var(--border)] px-4 text-[12px] text-[var(--text-secondary)]">
            <StatusDot tone={status.tone} />
            {status.text}
          </div>
        ) : null}
      </nav>
      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col",
          listOnPhone && apps?.length && "max-md:hidden",
        )}
      >
        {chosenPage ? (
          <button
            type="button"
            onClick={() => onSelect(app ? `app-${app.id}` : null)}
            className="easel-hover flex h-10 w-full shrink-0 items-center gap-1 border-b border-[var(--border)] px-2 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] md:hidden"
          >
            <ChevronLeft size={16} aria-hidden /> {app?.name ?? "Pages"}
          </button>
        ) : null}
        {/* The reveal wrapper is a grid whose row grows with its content. Left like that the
            page was as tall as its panels and its own scroller never had anything to scroll;
            the row is pinned to the space available instead. */}
        <RevealOnReady
          ready={apps !== null}
          className="min-h-0 flex-1 grid-rows-[minmax(0,1fr)] [&>.easel-reveal-content]:h-full [&>.easel-reveal-content]:min-h-0"
          skeleton={<CanvasSkeleton />}
        >
          {app && current ? (
            <PageEditor
              key={current.id}
              app={app}
              page={current}
              pages={appPages}
              automations={automations}
              forms={forms}
              version={version}
              recordId={records[current.id] ?? null}
              helpers={helpers}
              onAppChange={patchApp}
              onSaved={(p) => {
                setPages((list) => list.map((x) => (x.id === p.id ? p : x)));
                refreshStatus(app.id);
              }}
              onDelete={() => void deletePage(current)}
              onDuplicate={() => void duplicatePage(current)}
              onGoToPage={(id) => onSelect(id)}
              onOpenRecord={(pageId, recordId) => {
                setRecords((r) => ({ ...r, [pageId]: recordId }));
                onSelect(pageId);
              }}
              onSampleRecord={(pageId, recordId) =>
                setRecords((r) => (r[pageId] ? r : { ...r, [pageId]: recordId }))
              }
              onCloseRecord={() => {
                const home = appPages.find((p) => !p.layout.recordTableId);
                setRecords((r) => {
                  const next = { ...r };
                  delete next[current.id];
                  return next;
                });
                onSelect(home?.id ?? `app-${app.id}`);
              }}
            />
          ) : apps && !apps.length ? (
            <EmptyState
              icon={<AppWindow size={16} />}
              title="No apps yet"
              description="An app turns this base into something people can use without seeing the base: pages to browse, forms to add, buttons that act. Publish it at its own address when it is ready."
              action={
                canManage ? (
                  <Button variant="primary" size="sm" onClick={() => setNewApp(true)}>
                    <Plus size={14} aria-hidden /> New app
                  </Button>
                ) : null
              }
            />
          ) : app ? (
            <EmptyState
              icon={<LayoutDashboard size={16} />}
              title={appPages.length ? "Choose a page" : "This app has no pages yet"}
              description="Pages hold lists, details, forms, charts and buttons over this base’s data."
              action={
                canManage && !appPages.length ? (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={async () => {
                      const page = await createPage("blank");
                      if (page) onSelect(page.id);
                    }}
                  >
                    <Plus size={14} aria-hidden /> New page
                  </Button>
                ) : null
              }
            />
          ) : (
            <div className="h-full" />
          )}
        </RevealOnReady>
      </div>
      <NewAppDialog
        open={newApp}
        onOpenChange={setNewApp}
        onCreated={(created, createdPages) => {
          setApps((list) => [...(list ?? []), created]);
          setPages((list) => [...list, ...createdPages]);
          // A starter may have made a form; pick it up for the settings panels.
          apiGet<{ forms: FormDTO[] }>(`/api/bases/${baseId}/forms`)
            .then((r) => setForms(r.forms))
            .catch(() => {});
          onSelect(createdPages[0]?.id ?? `app-${created.id}`);
        }}
      />
    </div>
  );
}

/** Starting layouts for a single page. */
function pageStarter(
  kind: PageKind,
  tableId: string | null,
  fields: { id: string; type: string; name: string }[],
  schema: Parameters<typeof tableDefaults>[2],
): InterfaceLayout {
  if (kind === "blank" || !tableId) return { elements: [] };
  const el = (
    type: ElementType,
    x: number,
    y: number,
    w: number,
    h: number,
    config: InterfaceElement["config"] = {},
  ): InterfaceElement => ({
    id: newId(),
    type,
    x,
    y,
    w,
    h,
    config: { ...tableDefaults(type, tableId, schema), ...config },
  });
  if (kind === "record")
    return {
      recordTableId: tableId,
      elements: [
        {
          id: newId(),
          type: "detail",
          x: 0,
          y: 0,
          w: 12,
          h: 12,
          config: {
            sourceElementId: PAGE_RECORD,
            fieldIds: [],
            editableFieldIds: fields
              .filter((f) => FORM_FIELD_TYPES.has(f.type as never))
              .map((f) => f.id),
          },
        },
      ],
    };
  const select = fields.find((f) => f.type === "single_select");
  const number = fields.find((f) => ["number", "currency"].includes(f.type));
  const date = fields.find((f) => f.type === "date");
  if (kind === "dashboard") {
    const elements: InterfaceElement[] = [el("number", 0, 0, 3, 3, { title: "Records" })];
    if (number)
      elements.push(
        el("number", 3, 0, 3, 3, {
          title: `Total ${number.name.toLowerCase()}`,
          fn: "sum",
          valueFieldId: number.id,
          format: number.type === "currency" ? "currency" : "plain",
        }),
      );
    if (select) elements.push(el("filter", 9, 0, 3, 2, { filterFieldId: select.id }));
    if (select)
      elements.push(
        el("chart", 0, 3, 6, 7, { chart: "bar", groupFieldId: select.id, bucket: null }),
      );
    if (date)
      elements.push(
        el("chart", 6, 3, 6, 7, {
          chart: "line",
          groupFieldId: date.id,
          bucket: "month",
          fn: number ? "sum" : "count",
          valueFieldId: number?.id ?? null,
        }),
      );
    else if (select)
      elements.push(
        el("chart", 6, 3, 6, 7, { chart: "donut", groupFieldId: select.id, bucket: null }),
      );
    elements.push(el("list", 0, 10, 12, 9, { open: "none" }));
    return { elements };
  }
  const list = el("list", 0, 0, 6, 12, { open: "select" });
  return {
    elements: [
      list,
      {
        id: newId(),
        type: "detail",
        x: 6,
        y: 0,
        w: 6,
        h: 12,
        config: { sourceElementId: list.id, fieldIds: [], editableFieldIds: [] },
      },
    ],
  };
}

function AppOptions({
  app,
  onChange,
  onDelete,
  onError,
}: {
  app: AppDTO;
  onChange: (app: AppDTO) => void;
  onDelete: () => void;
  onError: (e: unknown) => void;
}) {
  const { baseId } = useBase();
  const [name, setName] = useState(app.name);
  useEffect(() => setName(app.name), [app.name]);
  const save = async (patch: { name?: string; icon?: string | null }) => {
    try {
      const res = await basePatch<{ app: AppDTO }>(`/api/bases/${baseId}/apps/${app.id}`, patch);
      onChange(res.app);
    } catch (e) {
      onError(e);
    }
  };
  return (
    <Popover>
      <Tooltip label="App settings">
        <PopoverTrigger asChild>
          <Button
            size="iconSm"
            variant="subtle"
            aria-label="App settings"
            className="shrink-0 data-[state=open]:bg-[var(--bg-hover)]"
          >
            <Settings2 size={14} aria-hidden />
          </Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="start" className="w-[300px] p-3">
        <span className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
          Name and icon
        </span>
        <div className="flex items-center gap-1.5">
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="Change icon"
                className="easel-hover flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)]"
              >
                <AppIcon icon={app.icon} size={20} />
              </button>
            </PopoverTrigger>
            <PopoverContent className="p-0">
              <IconPicker
                allowedTabs={["Emoji"]}
                value={app.icon ? { type: "emoji", emoji: app.icon } : null}
                onChange={(icon) =>
                  void save({ icon: icon && icon.type === "emoji" ? icon.emoji : null })
                }
                onRemove={() => void save({ icon: null })}
              />
            </PopoverContent>
          </Popover>
          <Input
            value={name}
            maxLength={120}
            aria-label="App name"
            onChange={(e) => setName(e.target.value)}
            onBlur={() => {
              const next = name.trim();
              if (next && next !== app.name) void save({ name: next });
              else setName(app.name);
            }}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            className="h-8"
          />
        </div>
        <p className="mt-2 text-[12px] leading-4 text-[var(--text-tertiary)] [text-wrap:pretty]">
          Shown at the top of the app. Like page changes, a new name reaches visitors when you
          publish.
        </p>
        <Button variant="danger" size="sm" className="mt-3" onClick={onDelete}>
          <Trash2 size={14} aria-hidden /> Delete app
        </Button>
      </PopoverContent>
    </Popover>
  );
}

function CanvasSkeleton() {
  return (
    <div className="p-6" aria-hidden>
      <Skeleton className="mb-4 h-7 w-[220px]" />
      <div className="grid grid-cols-4 gap-3">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[120px] w-full" radius={8} />
        ))}
      </div>
      <Skeleton className="mt-3 h-[300px] w-full" radius={8} />
    </div>
  );
}

function PageEditor({
  app,
  page,
  pages,
  automations,
  forms,
  version,
  recordId,
  helpers,
  onAppChange,
  onSaved,
  onDelete,
  onDuplicate,
  onGoToPage,
  onOpenRecord,
  onSampleRecord,
  onCloseRecord,
}: {
  app: AppDTO;
  page: InterfaceDTO;
  /** Every page of the app, in order. */
  pages: InterfaceDTO[];
  automations: AutomationDTO[];
  forms: FormDTO[];
  version: number;
  /** The record a record page is showing. */
  recordId: number | null;
  helpers: SettingsHelpers;
  onAppChange: (app: AppDTO) => void;
  onSaved: (p: InterfaceDTO) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onGoToPage: (pageId: string) => void;
  onOpenRecord: (pageId: string, recordId: number) => void;
  onSampleRecord: (pageId: string, recordId: number) => void;
  onCloseRecord: () => void;
}) {
  const { baseId, canManage, bundle, fieldsOf } = useBase();
  const { toast } = useToast();
  const [layout, setLayout] = useState<InterfaceLayout>(page.layout);
  const [name, setName] = useState(page.name);
  const [editing, setEditing] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(0);
  const [saves, setSaves] = useState(0);
  const canvas = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<{ layout: InterfaceLayout; name: string } | null>(null);
  const latest = useRef({ layout, name });
  latest.current = { layout, name };

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const saved = useRef(onSaved);
  saved.current = onSaved;
  const flush = useCallback(async () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const next = pending.current;
    if (!next) return;
    pending.current = null;
    try {
      const r = await basePatch<{ interface: InterfaceDTO }>(
        `/api/bases/${baseId}/interfaces/${page.id}`,
        next,
      );
      saved.current(r.interface);
      // The preview reads the saved draft, so what the elements show follows each save.
      setSaves((n) => n + 1);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  }, [baseId, page.id, toast]);
  // Leaving the page (or the tab) must not lose the last edit.
  useEffect(() => () => void flush(), [flush]);
  const persist = useCallback(
    (next: InterfaceLayout, nextName = latest.current.name) => {
      pending.current = { layout: next, name: nextName };
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => void flush(), 350);
    },
    [flush],
  );
  const update = (next: InterfaceLayout) => {
    setLayout(next);
    persist(next);
  };

  // The app as it would be published right now, with this page as it is on screen.
  const def = useMemo(
    () =>
      buildAppDef(
        app,
        pages.map((p) => (p.id === page.id ? { ...p, name, layout } : p)),
        forms,
        bundle.views,
      ),
    [app, pages, page.id, name, layout, forms, bundle.views],
  );
  const described = useMemo(
    () => describePages(def, bundle).find((p) => p.id === page.id)!,
    [def, bundle, page.id],
  );
  const byId = useMemo(
    () => new Map<string, PublicElement>(described.elements.map((e) => [e.id, e])),
    [described],
  );
  const api = useMemo(() => createApi(`/api/bases/${baseId}/apps/${app.id}`), [baseId, app.id]);
  const runtime = useMemo<Runtime>(
    () => ({
      api,
      app: {
        can: {
          submit: bundle.access === "edit" || bundle.access === "manage",
          edit: bundle.access === "edit" || bundle.access === "manage",
        },
        pages: [],
        ownOnly: false,
      },
      version: version + saves,
      refresh: () => setSaves((n) => n + 1),
      building: true,
      goToPage: onGoToPage,
      openRecord: (pageId, id) => onOpenRecord(pageId, id),
      closeRecord: onCloseRecord,
    }),
    [api, bundle.access, version, saves, onGoToPage, onOpenRecord, onCloseRecord],
  );
  // A record page opened from the page list borrows the first record its lists would show.
  const recordTable = layout.recordTableId ?? null;
  useEffect(() => {
    if (!recordTable || recordId) return;
    const opener = openersOf(def, def.pages.find((p) => p.id === page.id)!)[0];
    if (!opener) return;
    let live = true;
    api
      .query(opener.id)
      .then((res) => {
        const first = res.kind === "records" ? res.records[0] : null;
        if (live && first) onSampleRecord(page.id, first.id);
      })
      .catch((e) => {
        if (!(e instanceof ApiError)) throw e;
      });
    return () => {
      live = false;
    };
  }, [recordTable, recordId, page.id, api]);

  const colW = (width - GAP * (GRID_COLUMNS - 1)) / GRID_COLUMNS;
  const height = Math.max(...layout.elements.map((e) => e.y + e.h), 6) * (ROW + GAP) + 80;

  const drag = (e: React.PointerEvent, el: InterfaceElement, mode: "move" | "resize") => {
    // Only the main button drags; a right-click belongs to the panel's context menu.
    if (!editing || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    setActive(el.id);
    const sx = e.clientX;
    const sy = e.clientY;
    let next = el;
    const move = (ev: PointerEvent) => {
      const dx = Math.round((ev.clientX - sx) / (colW + GAP));
      const dy = Math.round((ev.clientY - sy) / (ROW + GAP));
      next =
        mode === "move"
          ? {
              ...el,
              x: Math.max(0, Math.min(GRID_COLUMNS - el.w, el.x + dx)),
              y: Math.max(0, el.y + dy),
            }
          : {
              ...el,
              w: Math.max(1, Math.min(GRID_COLUMNS - el.x, el.w + dx)),
              h: Math.max(1, Math.min(40, el.h + dy)),
            };
      setLayout((l) => ({ ...l, elements: l.elements.map((x) => (x.id === el.id ? next : x)) }));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setLayout((l) => {
        // Push anything the moved element now overlaps out of its way, then pack upwards.
        const others = l.elements
          .filter((x) => x.id !== next.id)
          .map((x) =>
            x.x < next.x + next.w &&
            x.x + x.w > next.x &&
            x.y < next.y + next.h &&
            x.y + x.h > next.y
              ? { ...x, y: next.y + next.h }
              : x,
          );
        const packed = { ...l, elements: compact([next, ...others]) };
        persist(packed);
        return packed;
      });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const add = async (type: ElementType, extra: InterfaceElement["config"] = {}) => {
    const meta = ELEMENT_META[type];
    const config = {
      ...elementDefaults(type, { schema: bundle, page: { id: page.id, layout }, pages, forms }),
      ...extra,
    };
    const w = type === "detail" && layout.recordTableId ? 12 : meta.w;
    const el: InterfaceElement = {
      id: newId(),
      type,
      ...firstFit(layout.elements, w, meta.h),
      w,
      h: meta.h,
      config,
    };
    update({ ...layout, elements: [...layout.elements, el] });
    setActive(el.id);
    // Bring what was just added into view; it may sit below the fold.
    requestAnimationFrame(() =>
      document
        .querySelector(`[data-interface-panel="${el.id}"]`)
        ?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() }),
    );
    // A form element (or a button that opens one) is never left without a form.
    const wantsForm = type === "form" || (type === "button" && config.action === "form");
    if (wantsForm && !config.formId) {
      const tableId = pageTableId(layout, bundle);
      const form = tableId ? await helpers.createForm(tableId) : null;
      if (form)
        setLayout((l) => {
          const next = {
            ...l,
            elements: l.elements.map((x) =>
              x.id === el.id ? { ...x, config: { ...x.config, formId: form.id } } : x,
            ),
          };
          persist(next);
          return next;
        });
    }
  };
  /**
   * A chart already set up as a trend: records per week over the first date in the page's
   * table (its created time if it has no date field), ready to switch to months or a running
   * total in the settings.
   */
  const addTimeSeries = () => {
    const tables = [
      ...bundle.tables.filter((t) => t.id === pageTableId(layout, bundle)),
      ...bundle.tables,
    ];
    for (const table of tables) {
      const dates = fieldsOf(table.id).filter((f) => operatorKind(f) === "date");
      const pick = dates.find((f) => f.type === "date") ?? dates[0];
      if (pick)
        return void add("chart", {
          tableId: table.id,
          groupFieldId: pick.id,
          chart: "line",
          fn: "count",
          bucket: "week",
        });
    }
    void add("chart");
  };
  const activeEl = layout.elements.find((e) => e.id === active) ?? null;

  // The same actions from a panel's hamburger menu and from right-clicking it, in either mode.
  const panelActions = (el: InterfaceElement) => ({
    edit: () => {
      setRenaming(0);
      setEditing(true);
      setActive(el.id);
    },
    rename: () => {
      setEditing(true);
      setActive(el.id);
      setRenaming((n) => n + 1);
    },
    duplicate: () => {
      const copy: InterfaceElement = {
        ...el,
        id: newId(),
        y: el.y + el.h,
        config: JSON.parse(JSON.stringify(el.config)) as InterfaceElement["config"],
      };
      // Everything at or below the copy's slot moves down to make room for it.
      const shifted = layout.elements.map((x) => (x.y >= copy.y ? { ...x, y: x.y + el.h } : x));
      update({ ...layout, elements: compact([...shifted, copy]) });
      setActive(copy.id);
    },
    fullWidth: () =>
      update({
        ...layout,
        elements: compact(
          layout.elements.map((x) => (x.id === el.id ? { ...x, x: 0, w: GRID_COLUMNS } : x)),
        ),
      }),
    toTop: () =>
      update({
        ...layout,
        elements: compact([
          { ...el, y: 0 },
          ...layout.elements.filter((x) => x.id !== el.id).map((x) => ({ ...x, y: x.y + el.h })),
        ]),
      }),
    remove: () => {
      update({ ...layout, elements: compact(layout.elements.filter((x) => x.id !== el.id)) });
      if (active === el.id) setActive(null);
    },
  });
  const panelItems = (
    el: InterfaceElement,
    Item: typeof MenuItem | typeof ContextMenuItem,
    Separator: typeof MenuSeparator | typeof ContextMenuSeparator,
  ) => {
    const actions = panelActions(el);
    return (
      <>
        <Item icon={<Pencil size={15} />} onSelect={actions.edit}>
          Edit element
        </Item>
        {TITLED.has(el.type) ? (
          <Item icon={<Type size={15} />} onSelect={actions.rename}>
            Rename
          </Item>
        ) : null}
        <Item icon={<Copy size={15} />} onSelect={actions.duplicate}>
          Duplicate
        </Item>
        <Item icon={<ArrowLeftRight size={15} />} onSelect={actions.fullWidth}>
          Make full width
        </Item>
        <Item icon={<ArrowUp size={15} />} onSelect={actions.toTop}>
          Move to top
        </Item>
        <Separator />
        <Item destructive icon={<Trash2 size={15} />} onSelect={actions.remove}>
          Delete
        </Item>
      </>
    );
  };

  return (
    <RuntimeProvider value={runtime}>
      <PageScope page={described} recordId={recordId}>
        <div className="flex h-full min-h-0">
          <div className="easel-scroll min-w-0 flex-1 overflow-y-auto">
            <div className="flex flex-wrap items-center gap-2 px-4 pt-4 sm:px-6 sm:pt-5">
              {editing ? (
                <Input
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    persist(layout, e.target.value);
                  }}
                  className="h-9 min-w-0 max-w-[360px] flex-1 text-[20px] font-semibold tracking-[-0.01em]"
                  aria-label="Page name"
                />
              ) : (
                <h1 className="min-w-0 flex-1 truncate text-[20px] font-semibold leading-9 tracking-[-0.01em]">
                  {name || "Untitled page"}
                </h1>
              )}
              <div className="ml-auto flex shrink-0 items-center gap-1">
                {canManage && editing ? (
                  <Menu modal={false}>
                    <MenuTrigger asChild>
                      <Button
                        size="sm"
                        variant="softPrimary"
                        className="data-[state=open]:bg-[var(--accent-bg-hover)]"
                      >
                        <Plus size={14} aria-hidden /> Add element
                      </Button>
                    </MenuTrigger>
                    <MenuContent className="w-[270px]">
                      {(Object.keys(ELEMENT_META) as ElementType[]).map((t) => (
                        <MenuItem
                          key={t}
                          icon={<Icon name={ELEMENT_META[t].icon} size={15} />}
                          description={ELEMENT_META[t].hint}
                          onSelect={() => void add(t)}
                        >
                          {ELEMENT_META[t].label}
                        </MenuItem>
                      ))}
                      <MenuSeparator />
                      <MenuItem
                        icon={<Icon name="LineChart" size={15} />}
                        description="A chart of records over time"
                        onSelect={addTimeSeries}
                      >
                        Time series
                      </MenuItem>
                    </MenuContent>
                  </Menu>
                ) : null}
                {canManage ? (
                  <Button
                    size="sm"
                    variant={editing ? "primary" : "subtle"}
                    onClick={() => {
                      setEditing((e) => !e);
                      setActive(null);
                    }}
                  >
                    {editing ? (
                      "Done"
                    ) : (
                      <>
                        <Pencil size={14} aria-hidden /> Edit page
                      </>
                    )}
                  </Button>
                ) : null}
                <PublishControl
                  app={app}
                  pageId={layout.recordTableId ? null : page.id}
                  onChange={onAppChange}
                  beforePublish={flush}
                />
                {canManage ? (
                  <Menu modal={false}>
                    <Tooltip label="Page options">
                      <MenuTrigger asChild>
                        <Button
                          size="icon"
                          variant="subtle"
                          aria-label="Page options"
                          className="data-[state=open]:bg-[var(--bg-hover)]"
                        >
                          <MoreHorizontal size={16} aria-hidden />
                        </Button>
                      </MenuTrigger>
                    </Tooltip>
                    <MenuContent align="end">
                      <MenuItem
                        icon={<Settings2 size={15} />}
                        onSelect={() => {
                          setEditing(true);
                          setActive(null);
                        }}
                      >
                        Page settings
                      </MenuItem>
                      <MenuItem icon={<Copy size={15} />} onSelect={onDuplicate}>
                        Duplicate page
                      </MenuItem>
                      <MenuItem destructive icon={<Trash2 size={15} />} onSelect={onDelete}>
                        Delete page
                      </MenuItem>
                    </MenuContent>
                  </Menu>
                ) : null}
              </div>
            </div>
            {layout.recordTableId ? (
              <p className="px-4 pt-1 text-[13px] text-[var(--text-secondary)] sm:px-6">
                Record page for{" "}
                {bundle.tables.find((t) => t.id === layout.recordTableId)?.name ??
                  "a deleted table"}
                {recordId ? "" : ". Open a record from a list to see it filled in."}
              </p>
            ) : null}
            <div className="px-4 py-4 sm:px-6">
              <div
                ref={canvas}
                data-stacked={false}
                className="group/grid relative"
                style={{ height }}
                onPointerDown={() => editing && setActive(null)}
              >
                {editing
                  ? Array.from({ length: GRID_COLUMNS }).map((_, i) => (
                      <div
                        key={i}
                        className="pointer-events-none absolute top-0 h-full rounded-[6px] bg-[var(--bg-hover)] opacity-40"
                        style={{ left: i * (colW + GAP), width: colW }}
                      />
                    ))
                  : null}
                {layout.elements.map((el) => {
                  const shown = byId.get(el.id);
                  const panel = (
                    <div
                      key={el.id}
                      data-interface-panel={el.id}
                      className={cn(
                        "group/panel absolute overflow-hidden rounded-[8px] bg-[var(--bg-primary)] transition-[left,top,width,height] duration-100",
                        CARD_TYPES.has(el.type) && "shadow-[0_0_0_1px_var(--border)]",
                        editing && "cursor-grab shadow-[0_0_0_1px_var(--border-strong)]",
                        editing && active === el.id && "shadow-[0_0_0_2px_var(--accent)]",
                      )}
                      style={{
                        left: el.x * (colW + GAP),
                        top: el.y * (ROW + GAP),
                        width: el.w * colW + (el.w - 1) * GAP,
                        height: el.h * ROW + (el.h - 1) * GAP,
                      }}
                      onPointerDown={(e) => drag(e, el, "move")}
                    >
                      <div
                        className={cn(
                          "easel-scroll h-full",
                          !["list", "kanban", "chart", "number", "detail"].includes(el.type) &&
                            "overflow-y-auto",
                          editing && "pointer-events-none",
                        )}
                      >
                        {shown ? <ElementBody el={shown} /> : null}
                      </div>
                      {editing ? (
                        <div
                          onPointerDown={(e) => drag(e, el, "resize")}
                          className="absolute bottom-0 right-0 h-4 w-4 cursor-nwse-resize"
                          aria-label="Resize"
                        >
                          <div className="absolute bottom-1 right-1 h-2 w-2 border-b-2 border-r-2 border-[var(--text-tertiary)]" />
                        </div>
                      ) : null}
                      {canManage ? (
                        <Menu modal={false}>
                          <Tooltip label="Element options">
                            <MenuTrigger asChild>
                              <button
                                type="button"
                                aria-label="Element options"
                                onPointerDown={(e) => e.stopPropagation()}
                                className="easel-hover absolute right-1.5 top-1.5 z-[2] flex h-6 w-6 items-center justify-center rounded-[6px] bg-[var(--bg-primary)] text-[var(--text-tertiary)] opacity-0 shadow-[0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:opacity-100 group-hover/panel:opacity-100 data-[state=open]:bg-[var(--bg-hover)] data-[state=open]:text-[var(--text-primary)] data-[state=open]:opacity-100"
                              >
                                <MenuIcon size={14} aria-hidden />
                              </button>
                            </MenuTrigger>
                          </Tooltip>
                          <MenuContent align="end" className="w-[190px]">
                            {panelItems(el, MenuItem, MenuSeparator)}
                          </MenuContent>
                        </Menu>
                      ) : null}
                    </div>
                  );
                  if (!canManage) return panel;
                  return (
                    <ContextMenu key={el.id}>
                      <ContextMenuTrigger asChild native={false}>
                        {panel}
                      </ContextMenuTrigger>
                      <ContextMenuContent>
                        {panelItems(el, ContextMenuItem, ContextMenuSeparator)}
                      </ContextMenuContent>
                    </ContextMenu>
                  );
                })}
                {!layout.elements.length ? (
                  <div className="absolute inset-0 flex items-center justify-center">
                    <EmptyState
                      compact
                      icon={<LayoutDashboard size={16} />}
                      title="This page is empty"
                      description={
                        canManage
                          ? "Add a list to browse records, a form to collect them, or numbers and charts to sum them up."
                          : undefined
                      }
                      action={
                        canManage ? (
                          <div className="flex flex-wrap justify-center gap-2">
                            {(["list", "form", "chart"] as ElementType[]).map((t) => (
                              <Button
                                key={t}
                                size="sm"
                                variant="softPrimary"
                                onClick={() => {
                                  setEditing(true);
                                  void add(t);
                                }}
                              >
                                <Icon name={ELEMENT_META[t].icon} size={14} />{" "}
                                {ELEMENT_META[t].label}
                              </Button>
                            ))}
                          </div>
                        ) : null
                      }
                    />
                  </div>
                ) : null}
              </div>
            </div>
          </div>
          {editing && activeEl ? (
            <ElementSettings
              focusTitle={renaming}
              el={activeEl}
              page={{ id: page.id, layout }}
              pages={pages}
              automations={automations}
              forms={forms}
              helpers={helpers}
              onChange={(next) =>
                update({
                  ...layout,
                  elements: layout.elements.map((x) => (x.id === next.id ? next : x)),
                })
              }
              onRemove={() => {
                update({
                  ...layout,
                  elements: compact(layout.elements.filter((x) => x.id !== activeEl.id)),
                });
                setActive(null);
              }}
              onClose={() => setActive(null)}
            />
          ) : editing ? (
            <PageSettings
              layout={layout}
              onChange={(patch) => update({ ...layout, ...patch })}
              onClose={() => setEditing(false)}
            />
          ) : null}
        </div>
      </PageScope>
    </RuntimeProvider>
  );
}
