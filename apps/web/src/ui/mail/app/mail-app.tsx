"use client";

import {
  DatabaseSurface,
  type LayoutOverrides,
  type PeekRenderProps,
} from "@/database/database-surface";
import type { DatabaseStore } from "@/database/store";
import type { FilterGroup, ViewDTO } from "@/database/types";
import { ViewIcon } from "@/database/ui/view-icon";
import { cn } from "@/lib/cn";
import { ApiError, apiGet, apiPatch, apiPost, apiPut } from "@/lib/fetcher";
import type { LabelDTO, MailBootstrap } from "@/lib/mail/types";
import { useDesktopMode } from "@/ui/app/desktop-mode";
import { Button } from "@/ui/button";
import { ErrorBoundary } from "@/ui/error-boundary";
import { AlertTriangle, ArrowLeft, Hourglass, Mail, Menu as MenuIcon, SquarePen } from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { openCompose } from "../compose/compose-store";
import { Onboarding } from "../empty";
import { MAIL_BOOT_KEY } from "../boot-cache";
import { publishMailBootstrap } from "../unread";
import { useMailStream } from "../use-mail-stream";
import {
  MailAppContext,
  type MailAppValue,
  type SettingsTab,
  isTypingTarget,
  keysTakenElsewhere,
} from "./context";
import { type MailSidebarAction, useDesktopMailTab } from "./desktop";
import { MailHeader } from "./mail-header";
import { MailList } from "./mail-list";
import { MailSidebar } from "./mail-sidebar";
import { folderOf } from "./model";
import { type SearchChip, chipConditions } from "./search";
import { MailSwitcher } from "./switcher";
import { ViewEditDialog } from "./view-actions";

const MailComposeRoot = dynamic(() => import("../compose-root").then((m) => m.MailComposeRoot), {
  ssr: false,
});

// What a click opens loads on that click (or while idle), not with the first paint of the list.
// Easel Agent lives in Mail too, with the person's mail to work from (search_mail, read_email,
// draft_email on the server). The open email is the page it starts from.
const AgentHost = dynamic(() => import("@/ui/ai/agent/panel").then((m) => m.AgentHost), {
  ssr: false,
});
const MailReader = dynamic(() => import("./mail-reader").then((m) => m.MailReader), {
  ssr: false,
});
const MailSettingsDialog = dynamic(
  () => import("./settings-dialog").then((m) => m.MailSettingsDialog),
  { ssr: false },
);
const LabelDialog = dynamic(() => import("../label-dialog").then((m) => m.LabelDialog), {
  ssr: false,
});
const ShortcutsDialog = dynamic(
  () => import("../shortcuts-dialog").then((m) => m.ShortcutsDialog),
  { ssr: false },
);

const SYNC_EVERY_MS = 60_000;

const LAYOUTS: LayoutOverrides = {
  table: ({ store, view }) => <MailList store={store} view={view} />,
};

function ReaderHost(props: PeekRenderProps & { onShown: (id: string | null) => void }) {
  const { onShown, pageId, closing } = props;
  useEffect(() => {
    onShown(closing ? null : pageId);
  }, [pageId, closing, onShown]);
  useEffect(() => () => onShown(null), [onShown]);
  return <MailReader {...props} />;
}

/**
 * Mail as its own app, Notion Mail's shape: a sidebar of views and folders, and the open view
 * as a calm mailbox list. Underneath it is the member's Mail database: every view is a database
 * view, every filter a database filter, every email a row; the mailbox look is a way of
 * drawing it. It follows the person: the same mail from any workspace.
 */
export function MailApp() {
  const { toast } = useToast();
  // The last bootstrap this browser saw paints the mailbox at once; the real one replaces it.
  const [boot, setBoot] = useState<MailBootstrap | null>(null);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(MAIL_BOOT_KEY);
      if (saved && !bootRef.current) {
        const parsed = JSON.parse(saved) as MailBootstrap;
        if (parsed?.database?.id) {
          setBoot(parsed);
          publishMailBootstrap(parsed);
        }
      }
    } catch {}
  }, []);
  const [bootFailed, setBootFailed] = useState<string | null>(null);
  const bootRef = useRef<MailBootstrap | null>(null);
  bootRef.current = boot;

  // One bootstrap request at a time: calls made while one is in flight share a single re-run
  // after it, so a burst of changes (a bulk archive, a sync, pushes) costs two requests, not ten.
  // Only the first load sets things up (`setup=1`); later ones only read.
  const bootInflight = useRef<Promise<MailBootstrap | null> | null>(null);
  const bootAgain = useRef(false);
  const setUp = useRef(false);
  const refreshBoot = useCallback(async (): Promise<MailBootstrap | null> => {
    if (bootInflight.current) {
      bootAgain.current = true;
      return bootInflight.current;
    }
    const run = async (): Promise<MailBootstrap | null> => {
      try {
        const next = await apiGet<MailBootstrap>(
          `/api/mail/bootstrap${setUp.current ? "" : "?setup=1"}`,
        );
        setUp.current = true;
        try {
          localStorage.setItem(MAIL_BOOT_KEY, JSON.stringify(next));
        } catch {}
        setBoot(next);
        setBootFailed(null);
        publishMailBootstrap(next);
        return next;
      } catch (e) {
        setBootFailed(e instanceof ApiError ? e.message : "Mail couldn’t be loaded");
        return null;
      }
    };
    bootInflight.current = (async () => {
      let result = await run();
      while (bootAgain.current) {
        bootAgain.current = false;
        result = await run();
      }
      bootInflight.current = null;
      return result;
    })();
    return bootInflight.current;
  }, []);
  useEffect(() => {
    void refreshBoot();
    const warm = () => void import("./mail-reader");
    if ("requestIdleCallback" in window) {
      const handle = window.requestIdleCallback(warm, { timeout: 3000 });
      return () => window.cancelIdleCallback(handle);
    }
    const timer = setTimeout(warm, 1500);
    return () => clearTimeout(timer);
  }, [refreshBoot]);

  // The Google / Microsoft redirect lands back here with a note about how it went.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("connected");
    const failed = params.get("error");
    if (!connected && !failed) return;
    if (connected) toast(`${connected} is connected. Pulling in your mail…`, { tone: "success" });
    else
      toast(
        failed === "google_unconfigured"
          ? "Google sign-in isn’t set up yet. Mail settings → Connecting Google walks through it."
          : "Couldn’t connect that account. Give it another try.",
        { tone: "error" },
      );
    params.delete("connected");
    params.delete("error");
    const rest = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${rest ? `?${rest}` : ""}`);
  }, [toast]);

  // ── The database, driven from the sidebar ──────────────────────────────────────────────────
  const storeRef = useRef<DatabaseStore | null>(null);
  const [store, setStore] = useState<DatabaseStore | null>(null);
  const [quick, setQuick] = useState<{ source: string | null; label: string | null }>({
    source: null,
    label: null,
  });
  const [chips, setChips] = useState<SearchChip[]>([]);
  const onStore = useCallback((s: DatabaseStore) => setStore(s), []);
  const views: ViewDTO[] = store?.container?.views ?? [];
  const view = store?.view ?? null;

  // Quick filters (one inbox, one label) sit on top of whichever view is open: the view's own
  // filter AND these, as a local (unsaved) filter.
  useEffect(() => {
    const s = storeRef.current;
    const b = bootRef.current;
    if (!s?.view || !b?.database) return;
    const extra: FilterGroup["conditions"] = [];
    const sourceOption = quick.source ? b.database.sources[quick.source] : null;
    if (sourceOption)
      extra.push({ property: b.database.props.source, operator: "is", value: sourceOption });
    if (quick.label)
      extra.push({ property: b.database.props.labels, operator: "contains", value: quick.label });
    extra.push(...chipConditions(chips, b.database));
    const base = s.view.filter;
    s.setLocalState((st) => ({
      ...st,
      filter: extra.length
        ? { op: "and", conditions: [...(base?.conditions.length ? [base] : []), ...extra] }
        : undefined,
    }));
  }, [quick.source, quick.label, chips, view?.id, view?.filter]);

  // The toolbar's "clear" drops the local filter: the quick filters follow.
  useEffect(() => {
    if (store && !store.localState.filter && (quick.source || quick.label || chips.length)) {
      setQuick({ source: null, label: null });
      setChips([]);
    }
  }, [store?.localState.filter]);

  const showView = useCallback((id: string) => {
    setQuick((q) => ({ ...q, label: null }));
    storeRef.current?.setViewId(id);
    document.querySelector("[data-mail-main]")?.scrollTo({ top: 0 });
  }, []);

  const addView = useCallback(async () => {
    const b = bootRef.current;
    const s = storeRef.current;
    if (!b?.database || !s) return;
    try {
      const inbox = s.container?.views.find((v) => folderOf(v) === "inbox");
      const res = await apiPost<{ view: ViewDTO }>(`/api/databases/${b.database.id}/views`, {
        layout: "table",
      });
      await s.refresh();
      s.setViewId(res.view.id);
      // A new view starts as a copy of the Inbox's shape: newest first, the mailbox columns.
      await s.updateView(
        {
          name: "New view",
          icon: "🏷️",
          filter: inbox?.filter ?? null,
          sorts: inbox?.sorts ?? [{ property: b.database.props.date, direction: "desc" }],
          visibleProperties: inbox?.visibleProperties ?? null,
          options: { openAs: "side", hideFilterBar: true },
        },
        res.view.id,
      );
      setEditing(res.view.id);
      toast("New view. Name it, then filter it to what belongs here.");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t add a view", { tone: "error" });
    }
  }, [toast]);

  // Row reloads asked for in quick succession collapse into one.
  const reloadTimer = useRef<number | null>(null);
  // Dragging views in the sidebar: their sort indexes follow the new order (folders keep theirs).
  const reorderViews = useCallback(
    async (ids: string[]) => {
      const s = storeRef.current;
      const all = s?.container?.views ?? [];
      const slots = ids
        .map((id) => all.find((v) => v.id === id)?.sortIndex ?? 0)
        .sort((x, y) => x - y);
      // Reuse the indexes these views already occupy, so folders in between keep their places.
      const unique = new Set(slots).size === slots.length;
      const target = unique ? slots : ids.map((_, i) => (i + 1) * 1024);
      try {
        await Promise.all(
          ids.map((id, i) =>
            all.find((v) => v.id === id)?.sortIndex === target[i]
              ? null
              : apiPatch(`/api/views/${id}`, { sortIndex: target[i] }),
          ),
        );
        await s?.refresh();
      } catch (e) {
        toast(e instanceof ApiError ? e.message : "Couldn’t reorder the views", { tone: "error" });
      }
    },
    [toast],
  );

  const reloadRows = useCallback(() => {
    if (reloadTimer.current) window.clearTimeout(reloadTimer.current);
    reloadTimer.current = window.setTimeout(() => {
      reloadTimer.current = null;
      void storeRef.current?.reloadRows();
    }, 200);
  }, []);
  const bootTimer = useRef<number | null>(null);
  const refreshSoon = useCallback(() => {
    reloadRows();
    if (bootTimer.current) window.clearTimeout(bootTimer.current);
    bootTimer.current = window.setTimeout(() => {
      bootTimer.current = null;
      void refreshBoot();
    }, 400);
  }, [reloadRows, refreshBoot]);

  // ── Keeping up with mail: sync now and every minute, and listen for pushes ────────────────
  const [syncing, setSyncing] = useState(false);
  const syncingRef = useRef(false);
  const lastSync = useRef(0);
  const ticks = useRef(0);
  const syncAll = useCallback(
    async (manual = false) => {
      const b = bootRef.current;
      // With Gmail push on, Gmail tells the server about new mail; the tab only checks in every
      // fifth minute as a safety net (or when asked). Worker addresses never need polling.
      const pollGmail = manual || !b?.gmailPush || ticks.current++ % 5 === 0;
      const ids = (b?.accounts ?? [])
        .filter((a) => a.status === "active" && a.kind !== "worker" && a.kind !== "retired")
        .filter((a) => a.kind !== "gmail" || pollGmail)
        .map((a) => a.id);
      if (!ids.length) return;
      if (syncingRef.current) return;
      syncingRef.current = true;
      setSyncing(true);
      lastSync.current = Date.now();
      try {
        await Promise.allSettled(ids.map((id) => apiPost(`/api/mail/accounts/${id}/sync`)));
        refreshSoon();
      } finally {
        syncingRef.current = false;
        setSyncing(false);
      }
    },
    [refreshSoon],
  );

  // Every (re)connect is a catch-up: whatever was announced while there was no socket.
  const live = useMailStream(boot?.database?.workspaceId ?? "", (event) => {
    refreshSoon();
  });
  const liveRef = useRef(live);
  liveRef.current = live;

  const accountKey = (boot?.accounts ?? []).map((a) => a.id).join(",");
  useEffect(() => {
    if (!accountKey) return;
    void syncAll();
    const tick = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void syncAll();
      // Without a socket (a network that blocks them) nothing is pushed, so this tick is also
      // how mail to a worker address and changes from other tabs show up. A sync that just
      // started refreshes when it ends.
      if (!liveRef.current && !syncingRef.current) refreshSoon();
    }, SYNC_EVERY_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastSync.current > SYNC_EVERY_MS)
        void syncAll();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(tick);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [accountKey, syncAll, refreshSoon]);

  useEffect(() => {
    window.addEventListener("easel:mail-changed", refreshSoon);
    return () => window.removeEventListener("easel:mail-changed", refreshSoon);
  }, [refreshSoon]);

  // ── Dialogs ────────────────────────────────────────────────────────────────────────────────
  const [settings, setSettings] = useState<{ open: boolean; tab: SettingsTab }>({
    open: false,
    tab: "accounts",
  });
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSwitcherOpen((o) => !o);
      }
    };
    const openIt = () => setSwitcherOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("easel:mail-switcher", openIt);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("easel:mail-switcher", openIt);
    };
  }, []);
  const [labelDialog, setLabelDialog] = useState<{
    open: boolean;
    label: LabelDTO | null;
    auto: boolean;
  }>({
    open: false,
    label: null,
    auto: false,
  });
  const [editing, setEditing] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const compose = useCallback(() => {
    const active = bootRef.current?.accounts.filter((a) => a.status === "active");
    if (!active?.length) {
      setSettings({ open: true, tab: "accounts" });
      return;
    }
    openCompose();
  }, []);

  useEffect(() => {
    let pendingG = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target) || keysTakenElsewhere())
        return;
      const named = (key: string) => views.find((v) => folderOf(v) === key);
      if (pendingG && Date.now() - pendingG < 1200) {
        pendingG = 0;
        const target =
          e.key === "i"
            ? named("inbox")
            : e.key === "s"
              ? named("sent")
              : e.key === "d"
                ? named("drafts")
                : e.key === "a"
                  ? named("all")
                  : e.key === "t"
                    ? named("trash")
                    : null;
        if (target) {
          e.preventDefault();
          showView(target.id);
        }
        return;
      }
      if (e.key === "g") pendingG = Date.now();
      else if (e.key === "c") {
        e.preventDefault();
        compose();
      } else if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [views, showView, compose]);

  const value = useMemo<MailAppValue | null>(
    () =>
      boot?.database
        ? {
            boot,
            info: boot.database,
            compose,
            editLabel: (label, auto) => setLabelDialog({ open: true, label, auto: !!auto }),
            openSettings: (tab = "accounts") => setSettings({ open: true, tab }),
            refreshBoot,
            syncing,
            syncAll: () => void syncAll(true),
            openId,
            chips,
            setChips,
          }
        : null,
    [boot, compose, refreshBoot, syncing, syncAll, openId, chips],
  );

  const toolbar = useCallback(
    (s: DatabaseStore) => (
      <MailHeader store={s} onEditView={() => setEditing(s.view?.id ?? null)} />
    ),
    [],
  );
  const renderPeek = useCallback(
    (props: PeekRenderProps) => <ReaderHost {...props} onShown={setOpenId} />,
    [],
  );

  // In Easel Desktop the sidebar is the window's (./desktop): this tab tells it what's open and
  // does what's clicked in it.
  const desktopTab = useDesktopMode() === "tab";
  const sidebarState = useMemo(
    () =>
      boot?.database
        ? {
            boot,
            views,
            activeViewId: view?.id ?? null,
            quickSource: quick.source,
            quickLabel: quick.label,
            syncing,
          }
        : null,
    // The store's own list, not the fallback `[]` made each render.
    [boot, store?.container?.views, view?.id, quick.source, quick.label, syncing],
  );
  const onSidebarAction = useCallback(
    (a: MailSidebarAction) => {
      switch (a.action) {
        case "view":
          return showView(a.id);
        case "source":
          return setQuick((q) => ({ ...q, source: a.id }));
        case "label":
          return setQuick((q) => ({ ...q, label: a.id }));
        case "add-view":
          return void addView();
        case "edit-view":
          return setEditing(a.id);
        case "reorder-views":
          return void reorderViews(a.ids);
        case "reorder-labels":
          return void apiPut("/api/mail/labels/order", { ids: a.ids }).then(() => refreshBoot());
        case "edit-label":
          return setLabelDialog({
            open: true,
            label: bootRef.current?.labels.find((l) => l.id === a.labelId) ?? null,
            auto: !!a.auto,
          });
        case "settings":
          return setSettings({ open: true, tab: a.tab ?? "accounts" });
        case "compose":
          return compose();
        case "shortcuts":
          return setShortcutsOpen(true);
        case "switcher":
          return setSwitcherOpen(true);
        case "sync":
          return void syncAll(true);
        case "refresh":
          return void refreshBoot();
      }
    },
    [showView, addView, reorderViews, refreshBoot, compose, syncAll],
  );
  useDesktopMailTab({
    title: view?.name || "Mail",
    state: sidebarState,
    onAction: onSidebarAction,
    onCommand: (command) => {
      if (command === "switcher") setSwitcherOpen(true);
      else if (command === "compose") compose();
      else if (command === "shortcuts") setShortcutsOpen(true);
      else setSettings({ open: true, tab: "general" });
    },
  });

  // ── States before the database ───────────────────────────────────────────────────────────
  if (bootFailed && !boot)
    return (
      <Frame>
        <div className="flex flex-1 items-center justify-center px-6">
          <div className="max-w-[380px] text-center">
            <AlertTriangle size={20} className="mx-auto text-[var(--text-tertiary)]" />
            <p className="mt-3 text-[15px] font-medium">Mail couldn’t be loaded</p>
            <p className="mt-1 text-[13px] text-[var(--text-secondary)]">{bootFailed}</p>
            <Button className="mt-4" size="sm" variant="outline" onClick={() => void refreshBoot()}>
              Try again
            </Button>
          </div>
        </div>
      </Frame>
    );

  if (!boot) return <MailSkeleton />;

  const pending = boot.accounts.filter((a) => a.status === "pending");
  const broken = boot.accounts.filter(
    (a) => a.status === "active" && (a.syncState === "needs_reauth" || a.syncState === "error"),
  );
  const noAccounts = boot.accounts.length === 0;

  return (
    <Frame>
      {value ? (
        <MailAppContext.Provider value={value}>
          {desktopTab ? null : (
            <MailSidebar
              store={store}
              views={views}
              activeViewId={view?.id ?? null}
              quickSource={quick.source}
              quickLabel={quick.label}
              onView={showView}
              onSource={(source) => setQuick((q) => ({ ...q, source }))}
              onLabel={(label) => setQuick((q) => ({ ...q, label }))}
              onAddView={() => void addView()}
              onEditView={(v) => setEditing(v.id)}
              onReorderViews={(ids) => void reorderViews(ids)}
              onReorderLabels={(ids) =>
                void apiPut("/api/mail/labels/order", { ids }).then(() => refreshBoot())
              }
              onShortcuts={() => setShortcutsOpen(true)}
            />
          )}
          <main
            data-mail-main
            className="easel-touch-scroll relative min-w-0 flex-1 overflow-y-auto easel-scroll"
          >
            {noAccounts && !pending.length ? (
              <Onboarding boot={boot} onAdded={() => void refreshBoot()} />
            ) : (
              <div className="mx-auto w-full max-w-[1200px] px-4 md:px-12">
                {desktopTab ? null : (
                  <MobileBar
                    onCompose={compose}
                    views={views}
                    activeId={view?.id ?? null}
                    onView={showView}
                    workspaceSlug={boot.database!.workspaceSlug}
                  />
                )}
                {pending.map((a) => (
                  <Banner key={a.id} icon={<Hourglass size={15} />}>
                    <strong className="font-medium">{a.address}</strong> is waiting for a platform
                    admin to approve it. Once it is, mail sent to it lands here and you can write
                    from it.
                  </Banner>
                ))}
                {broken.map((a) => (
                  <Banner
                    key={a.id}
                    tone="warn"
                    icon={<AlertTriangle size={15} />}
                    action={
                      a.syncState === "needs_reauth" ? (
                        <Button asChild size="xs" variant="outline">
                          <a
                            href={`/api/mail/${a.kind === "outlook" ? "outlook" : "google"}/connect`}
                          >
                            Reconnect
                          </a>
                        </Button>
                      ) : (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => setSettings({ open: true, tab: "accounts" })}
                        >
                          Details
                        </Button>
                      )
                    }
                  >
                    <strong className="font-medium">{a.address}</strong>{" "}
                    {a.syncState === "needs_reauth"
                      ? "needs to be reconnected before new mail can arrive."
                      : `couldn’t sync: ${a.syncError ?? "something went wrong"}.`}
                  </Banner>
                ))}
                <ErrorBoundary label="Mail" resetKey={boot.database!.id}>
                  <DatabaseSurface
                    key={boot.database!.id}
                    databaseId={boot.database!.id}
                    storeRef={storeRef}
                    onStore={onStore}
                    toolbar={toolbar}
                    layouts={LAYOUTS}
                    renderPeek={renderPeek}
                    hideCount
                    rowNoun={{ one: "email", many: "emails" }}
                  />
                </ErrorBoundary>
              </div>
            )}
          </main>

          {settings.open ? (
            <MailSettingsDialog
              open
              tab={settings.tab}
              onTab={(tab) => setSettings({ open: true, tab })}
              onClose={() => setSettings((s) => ({ ...s, open: false }))}
              boot={boot}
              onChanged={() => void refreshBoot().then(reloadRows)}
              onEditLabel={(id, auto) =>
                setLabelDialog({
                  open: true,
                  label: boot.labels.find((l) => l.id === id) ?? null,
                  auto: !!auto,
                })
              }
            />
          ) : null}
          {labelDialog.open ? (
            <LabelDialog
              open
              label={labelDialog.label}
              startAuto={labelDialog.auto}
              ai={boot.ai}
              onClose={() => setLabelDialog({ open: false, label: null, auto: false })}
              onSaved={() => {
                setLabelDialog({ open: false, label: null, auto: false });
                void refreshBoot();
                void storeRef.current?.refresh();
              }}
              onDeleted={(id) => {
                setLabelDialog({ open: false, label: null, auto: false });
                if (quick.label === id) setQuick((q) => ({ ...q, label: null }));
                void refreshBoot();
                void storeRef.current?.refresh();
              }}
            />
          ) : null}
          {store && editing ? (
            <ViewEditDialog
              store={store}
              view={views.find((v) => v.id === editing) ?? null}
              open={!!editing}
              onClose={() => setEditing(null)}
            />
          ) : null}
          {shortcutsOpen ? <ShortcutsDialog open onClose={() => setShortcutsOpen(false)} /> : null}
          {switcherOpen ? (
            <MailSwitcher
              open
              onOpenChange={setSwitcherOpen}
              views={views}
              onView={showView}
              onLabel={(label) => setQuick((q) => ({ ...q, label }))}
              onSearchFrom={(person) => {
                setChips([
                  { kind: "from", value: person.address, label: person.name || person.address },
                ]);
                window.dispatchEvent(new CustomEvent("easel:mail-search"));
              }}
              onShortcuts={() => setShortcutsOpen(true)}
              workspaceSlug={boot.database!.workspaceSlug}
            />
          ) : null}
        </MailAppContext.Provider>
      ) : (
        <div className="flex flex-1 items-center justify-center text-[14px] text-[var(--text-secondary)]">
          <Mail size={16} className="mr-2" /> Setting up your Mail…
        </div>
      )}
      <ErrorBoundary label="Compose" compact>
        <MailComposeRoot />
      </ErrorBoundary>
      <ErrorBoundary label="Easel Agent" fallback={() => null}>
        <AgentHost
          page={openId ? { id: openId, title: "This email" } : null}
          mobile={false}
          besidePanel={!!openId}
        />
      </ErrorBoundary>
    </Frame>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="flex w-full overflow-hidden bg-[var(--bg-primary)]"
      style={{ height: "calc(100dvh - var(--easel-banner-height, 0px))" }}
    >
      {children}
    </div>
  );
}

/** On a phone the sidebar is gone: a view menu and the pen take its place. */
function MobileBar({
  onCompose,
  views,
  activeId,
  onView,
  workspaceSlug,
}: {
  onCompose: () => void;
  views: ViewDTO[];
  activeId: string | null;
  onView: (id: string) => void;
  workspaceSlug: string;
}) {
  const active = views.find((v) => v.id === activeId);
  return (
    <div className="flex items-center gap-2 pt-3 md:hidden">
      <Menu>
        <MenuTrigger asChild>
          <button
            type="button"
            className="flex h-8 items-center gap-1.5 rounded-[6px] px-2 text-[14px] font-medium hover:bg-[var(--bg-hover)]"
          >
            <MenuIcon size={16} /> {active?.name ?? "Mail"}
          </button>
        </MenuTrigger>
        <MenuContent align="start" className="w-[240px]">
          {views.map((v) => (
            <MenuItem
              key={v.id}
              icon={<ViewIcon view={v} size={15} />}
              onSelect={() => onView(v.id)}
              hint={v.id === activeId ? "✓" : undefined}
            >
              {v.name}
            </MenuItem>
          ))}
          <MenuSeparator />
          <MenuItem
            icon={<ArrowLeft size={15} />}
            onSelect={() => {
              window.location.href = `/w/${workspaceSlug}`;
            }}
          >
            Back to Easel
          </MenuItem>
        </MenuContent>
      </Menu>
      <Button variant="primary" size="sm" className="ml-auto" onClick={onCompose}>
        <SquarePen size={14} /> New
      </Button>
    </div>
  );
}

function MailSkeleton() {
  return (
    <Frame>
      <div className="hidden w-[248px] shrink-0 bg-[var(--bg-secondary)] p-3 md:block">
        <Skeleton className="h-7 w-[70%]" />
        <div className="mt-6 space-y-2.5">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-4" style={{ width: `${72 - i * 6}%` }} />
          ))}
        </div>
      </div>
      <div className="min-w-0 flex-1 px-6 pt-5 md:px-12">
        <Skeleton className="h-6 w-28" />
        <div className="mt-6 space-y-3">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <div key={i} className="flex items-center gap-4">
              <Skeleton className="h-4 w-[160px]" />
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-4 w-[60px]" />
            </div>
          ))}
        </div>
      </div>
    </Frame>
  );
}

function Banner({
  icon,
  children,
  action,
  tone,
}: {
  icon: React.ReactNode;
  children: React.ReactNode;
  action?: React.ReactNode;
  tone?: "warn";
}) {
  return (
    <div
      role="status"
      className={cn(
        "mt-3 flex items-center gap-2.5 rounded-[8px] px-3 py-2 text-[13px]",
        tone === "warn"
          ? "bg-[var(--color-bg-orange,rgba(251,236,221,1))] text-[var(--text-primary)]"
          : "bg-[var(--bg-hover)] text-[var(--text-secondary)]",
      )}
    >
      <span className="shrink-0 text-[var(--text-tertiary)]">{icon}</span>
      <span className="min-w-0 flex-1 [text-wrap:pretty]">{children}</span>
      {action}
    </div>
  );
}
