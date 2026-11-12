"use client";

import { PresenceAvatars } from "@/collab/presence-avatars";
import { cn } from "@/lib/cn";
import { apiPatch, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { IconPicker } from "@/ui/emoji-picker";
import { Database, HardDrive, Keyboard, Link2, MoreHorizontal, Trash2 } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { PageIcon } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useBaseRoom } from "../collab";
import type { BaseBundle } from "../types";
import { AutomationsTab } from "./automations/automations-tab";
import { BASE_SCREEN_HEIGHT } from "./base-screen-layout";
import { BaseProvider, useBase } from "./context";
import { type DataRoute, DataTab, RECORD_ENTRY, dataPath } from "./data-tab";
import { FormsTab } from "./forms/forms-tab";
import { InterfacesTab } from "./interfaces/interfaces-tab";
import { UndoStack } from "./mutations";
import { ShortcutsDialog } from "./shortcuts-dialog";

type Tab = "data" | "automations" | "interfaces" | "forms";

type Route = { tab: Tab; data: DataRoute; itemId: string | null };

function parse(path: string[], bundle: BaseBundle): Route {
  const firstTable = [...bundle.tables].sort((a, b) => a.position - b.position)[0];
  const firstView = (tableId: string) =>
    bundle.views.filter((v) => v.tableId === tableId).sort((a, b) => a.position - b.position)[0]
      ?.id ?? "";
  const fallback: DataRoute = {
    tableId: firstTable?.id ?? "",
    viewId: firstTable ? firstView(firstTable.id) : "",
  };
  const [head, a, b, c, d, e] = path;
  if (head === "automations" || head === "interfaces" || head === "forms")
    return { tab: head, data: fallback, itemId: a ?? null };
  if (head === "t" && a && bundle.tables.some((t) => t.id === a)) {
    const viewId =
      b === "v" && c && bundle.views.some((v) => v.id === c && v.tableId === a) ? c : firstView(a);
    // `…/r/<id>` opens that record's panel, so a record can be linked to.
    const recordId = b === "v" && d === "r" && e && /^\d{1,15}$/.test(e) ? Number(e) : null;
    return { tab: "data", data: { tableId: a, viewId, recordId }, itemId: null };
  }
  return { tab: "data", data: fallback, itemId: null };
}

function pathOf(route: Route): string {
  if (route.tab !== "data") return `${route.tab}${route.itemId ? `/${route.itemId}` : ""}`;
  return dataPath(route.data);
}

/** A base lives at its page URL; the tab, table and view are kept in `?at=`. */
const readAt = () =>
  typeof window === "undefined"
    ? []
    : (new URLSearchParams(window.location.search).get("at") ?? "").split("/").filter(Boolean);

export function BaseScreen({ initial }: { initial: BaseBundle }) {
  return (
    <BaseProvider initial={initial}>
      <Screen />
    </BaseProvider>
  );
}

const TABS: { id: Tab; label: string }[] = [
  { id: "data", label: "Data" },
  { id: "automations", label: "Automations" },
  { id: "interfaces", label: "Interfaces" },
  { id: "forms", label: "Forms" },
];

function Screen() {
  const { bundle, baseId } = useBase();
  // Read through the router so the server render and hydration agree on the starting tab.
  const params = useSearchParams();
  const [route, setRoute] = useState<Route>(() =>
    parse((params?.get("at") ?? "").split("/").filter(Boolean), bundle),
  );
  const undo = useRef(new UndoStack()).current;
  const room = useBaseRoom(baseId);

  const current = useRef(route);
  current.current = route;
  const go = useCallback(
    (next: Route, replace = false) => {
      const had = current.current.tab === "data" && !!current.current.data.recordId;
      const has = next.tab === "data" && !!next.data.recordId;
      setRoute(next);
      const url = `/${baseId}?at=${pathOf(next)}`;
      // The entry that opened a record is marked, so closing the panel can step back over
      // it. Stepping to another record keeps the mark; anything else drops it.
      if (replace)
        window.history.replaceState(
          has && window.history.state?.[RECORD_ENTRY] ? { [RECORD_ENTRY]: true } : null,
          "",
          url,
        );
      else window.history.pushState(has && !had ? { [RECORD_ENTRY]: true } : null, "", url);
    },
    [baseId],
  );

  useEffect(() => {
    const onPop = () => setRoute(parse(readAt(), bundle));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [bundle]);

  // A deleted table or view falls back to the first one.
  useEffect(() => {
    if (route.tab !== "data") return;
    const table = bundle.tables.find((t) => t.id === route.data.tableId);
    const view = bundle.views.find(
      (v) => v.id === route.data.viewId && v.tableId === route.data.tableId,
    );
    if (!table || !view) go(parse(table ? ["t", table.id] : [], bundle), true);
  }, [bundle, route, go]);

  return (
    <div className="flex flex-col overflow-hidden" style={{ height: BASE_SCREEN_HEIGHT }}>
      <BaseHeader
        tab={route.tab}
        onTab={(tab) =>
          go({ ...route, tab, itemId: null, data: { ...route.data, recordId: null } })
        }
        room={room}
        place={route.tab === "data" ? `${route.data.tableId}:${route.data.viewId}` : null}
        onGoTo={(placeId) => {
          const [tableId, viewId] = placeId.split(":");
          if (tableId && viewId) go({ tab: "data", data: { tableId, viewId }, itemId: null });
        }}
      />
      <div key={route.tab} className="easel-view-enter flex min-h-0 flex-1 flex-col">
        {route.tab === "data" ? (
          route.data.tableId ? (
            <DataTab
              route={route.data}
              onRoute={(d, replace) =>
                go({ ...route, data: { ...route.data, ...d } as DataRoute }, replace)
              }
              room={room}
              undo={undo}
            />
          ) : null
        ) : route.tab === "automations" ? (
          <AutomationsTab
            selected={route.itemId}
            onSelect={(id) => go({ ...route, itemId: id })}
            room={room}
          />
        ) : route.tab === "interfaces" ? (
          <InterfacesTab
            selected={route.itemId}
            onSelect={(id) => go({ ...route, itemId: id })}
            room={room}
          />
        ) : (
          <FormsTab selected={route.itemId} onSelect={(id) => go({ ...route, itemId: id })} />
        )}
      </div>
    </div>
  );
}

function BaseHeader({
  tab,
  onTab,
  room,
  place,
  onGoTo,
}: {
  tab: Tab;
  onTab: (t: Tab) => void;
  room: ReturnType<typeof useBaseRoom>;
  place: string | null;
  onGoTo: (placeId: string) => void;
}) {
  const { bundle, baseId, canManage, setBase } = useBase();
  const { toast } = useToast();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const [name, setName] = useState(bundle.base.name);
  const discard = useRef(false);
  const savePage = async (patch: { title?: string; icon?: unknown }) => {
    try {
      await apiPatch(`/api/pages/${baseId}`, patch);
      if (patch.title !== undefined) setBase({ name: patch.title });
      if (patch.icon !== undefined) setBase({ pageIcon: patch.icon as never });
      window.dispatchEvent(
        new CustomEvent("easel:page-meta", { detail: { id: baseId, ...patch } }),
      );
      router.refresh();
    } catch (e) {
      toast((e as Error).message || "Could not save the change", { tone: "error" });
    }
  };
  const storageLabel = bundle.base.storage === "d1" ? "Dedicated database" : "Shared storage";
  return (
    <header className="flex h-12 shrink-0 items-center gap-1 border-b border-[var(--border)] px-3 sm:px-4">
      <Popover>
        <PopoverTrigger asChild disabled={!canManage}>
          <button
            type="button"
            aria-label={canManage ? "Change icon" : "Base icon"}
            className="easel-hover flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] disabled:cursor-default enabled:hover:bg-[var(--bg-hover)] enabled:active:bg-[var(--bg-active)] data-[state=open]:bg-[var(--bg-hover)]"
          >
            <PageIcon icon={bundle.base.pageIcon as never} kind="base" size={20} />
          </button>
        </PopoverTrigger>
        <PopoverContent className="p-0">
          <IconPicker
            value={bundle.base.pageIcon as never}
            onChange={(icon) => void savePage({ icon })}
            onRemove={() => void savePage({ icon: null })}
          />
        </PopoverContent>
      </Popover>
      {editing ? (
        <Input
          autoFocus
          value={name}
          aria-label="Base name"
          maxLength={120}
          onChange={(e) => setName(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={() => {
            setEditing(false);
            const next = name.trim();
            if (!discard.current && next && next !== bundle.base.name)
              void savePage({ title: next });
            discard.current = false;
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") discard.current = true;
            if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
          }}
          className="h-7 w-[220px] max-w-[40vw] px-1.5 font-semibold"
        />
      ) : (
        <button
          type="button"
          disabled={!canManage}
          onClick={() => {
            setName(bundle.base.name);
            setEditing(true);
          }}
          title={canManage ? "Rename" : undefined}
          className="easel-hover h-7 min-w-0 max-w-[120px] shrink truncate rounded-[8px] px-1.5 text-[14px] font-semibold disabled:cursor-default enabled:hover:bg-[var(--bg-hover)] enabled:active:bg-[var(--bg-active)] sm:max-w-[260px]"
        >
          {bundle.base.name || "Untitled base"}
        </button>
      )}
      <nav
        className="ml-2 flex h-full min-w-0 items-stretch gap-0.5 overflow-x-auto [scrollbar-width:none] sm:ml-4"
        role="tablist"
        aria-label="Base sections"
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => onTab(t.id)}
            className={cn(
              "easel-hover relative flex shrink-0 items-center px-2.5 text-[14px]",
              tab === t.id
                ? "font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
            )}
          >
            {t.label}
            {tab === t.id ? (
              <span
                aria-hidden
                className="absolute inset-x-2.5 bottom-0 h-[2px] rounded-full bg-[var(--text-primary)]"
              />
            ) : null}
          </button>
        ))}
      </nav>
      <div className="ml-auto flex shrink-0 items-center gap-2 pl-2">
        <PresenceAvatars
          room={room}
          size={24}
          places={bundle.views.map((v) => ({
            id: `${v.tableId}:${v.id}`,
            name: `${bundle.tables.find((t) => t.id === v.tableId)?.name ?? "Table"} · ${v.name}`,
          }))}
          currentPlace={place}
          onGoTo={onGoTo}
        />
        <Tooltip
          label={storageLabel}
          description={
            bundle.base.storage === "d1"
              ? "This base has its own D1 database."
              : "This base’s tables live in the workspace database. Bases created while the server has a Cloudflare D1 API token get a database of their own; this one was created without it."
          }
        >
          <span className="hidden cursor-default items-center gap-1 whitespace-nowrap text-[12px] text-[var(--text-tertiary)] md:flex">
            {bundle.base.storage === "d1" ? (
              <Database size={14} aria-hidden />
            ) : (
              <HardDrive size={14} aria-hidden />
            )}
            {storageLabel}
          </span>
        </Tooltip>
        <Menu modal={false}>
          <Tooltip label="Base options">
            <MenuTrigger asChild>
              <Button
                size="icon"
                variant="subtle"
                aria-label="Base options"
                className="data-[state=open]:bg-[var(--bg-hover)]"
              >
                <MoreHorizontal size={16} />
              </Button>
            </MenuTrigger>
          </Tooltip>
          <MenuContent align="end" className="w-[240px]">
            <MenuItem
              icon={<Link2 size={15} />}
              onSelect={() => {
                navigator.clipboard.writeText(window.location.href).then(
                  () => toast("Link copied"),
                  () => toast("Could not copy the link", { tone: "error" }),
                );
              }}
            >
              Copy link to this view
            </MenuItem>
            <MenuItem icon={<Keyboard size={15} />} onSelect={() => setShortcuts(true)}>
              Keyboard shortcuts
            </MenuItem>
            {canManage ? (
              <>
                <MenuSeparator />
                <p className="px-2 py-1.5 text-[12px] leading-4 text-[var(--text-secondary)] [text-wrap:pretty]">
                  Sharing and access follow this page. Use Share in the top bar.
                </p>
                <MenuSeparator />
              </>
            ) : null}
            {canManage ? (
              <MenuItem
                destructive
                icon={<Trash2 size={15} />}
                onSelect={async () => {
                  try {
                    await apiPost(`/api/pages/${baseId}/archive`);
                    window.dispatchEvent(new Event("easel:sidebar-refresh"));
                    toast(`Moved “${bundle.base.name}” to the trash`);
                    router.push("/");
                  } catch (e) {
                    toast((e as Error).message || "Could not move the base to the trash", {
                      tone: "error",
                    });
                  }
                }}
              >
                Move to trash
              </MenuItem>
            ) : null}
          </MenuContent>
        </Menu>
      </div>
      <ShortcutsDialog open={shortcuts} onOpenChange={setShortcuts} />
    </header>
  );
}
