"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import {
  DEFAULT_COLUMNS,
  FOLDER_LABELS,
  LABEL_COLORS,
  type LabelDTO,
  type MailBootstrap,
  type MessageDTO,
  type TableColumn,
  type ThreadPatch,
  type ThreadRow,
  type ViewDTO,
  type ViewFilter,
} from "@/lib/mail/types";
import {
  INBOX,
  type MailLocation,
  type MailRoute,
  type ViewState,
  applyPatch,
  baseView,
  flatten,
  groupInverses,
  groupRows,
  insertSorted,
  mailHref,
  matchesFilter,
  neighbour,
  parseMailRoute,
  patchMessage,
  sameView,
  sortRows,
  toQuery,
} from "@/lib/mail/ui";
import { parseWorkspacePath } from "@/lib/paths";
import { readStorage, writeStorage } from "@/lib/storage";
import { useIsCompact, useIsMobile } from "@/lib/use-media-query";
import { useWorkspace } from "@/ui/app/providers";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { Check, Loader2, Menu as MenuIcon, PenLine, Tag, X } from "@/ui/icons";
import { Archive, Trash2 } from "@/ui/icons";
import { ListSkeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccountsDialog } from "./accounts-dialog";
import { ComposeHost } from "./compose/compose-host";
import { openCompose } from "./compose/compose-store";
import { buildReply } from "./compose/reply";
import { DraftsList } from "./drafts-list";
import { NothingHere, Onboarding } from "./empty";
import { LabelDialog } from "./label-dialog";
import { LabelPicker } from "./label-picker";
import { MailRail } from "./rail";
import { Reader, type ReplyMode } from "./reader";
import { ShortcutsDialog } from "./shortcuts-dialog";
import { type CollectionProps, ThreadList } from "./thread-list";
import { ThreadTable } from "./thread-table";
import { ColumnsMenu, FilterBar, GroupMenu, LayoutToggle, SearchBox, SortMenu } from "./toolbar";
import { publishMailUnread } from "./unread";
import { forgetThread, prefetchThread, useThreads } from "./use-mail";
import { useMailStream } from "./use-mail-stream";
import { ViewDialog } from "./view-dialog";

const SYNC_EVERY_MS = 60_000;
const LIST_WIDTH = 420;

type LayoutPref = "list" | "table";
const layoutKey = (workspaceId: string) => `easel:mail:layout:${workspaceId}`;

const normalised = (s: ViewState): ViewState => ({
  ...s,
  filter: { ...s.filter, accountId: undefined, q: undefined },
});

/** Opening mail marks it read, and a Reply-all is wrong without a thread: ignore text fields. */
function typing(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el?.closest) return false;
  return !!el.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']");
}

export function MailScreen() {
  const { workspace } = useWorkspace();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const compact = useIsCompact();
  const mobile = useIsMobile();

  // ── Where we are ──────────────────────────────────────────────────────────────────────────
  const sub = (parseWorkspacePath(pathname)?.sub ?? "").replace(/^mail\/?/, "");
  const search = searchParams.toString();
  const route = useMemo(() => parseMailRoute(sub, search), [sub, search]);
  const routeRef = useRef(route);
  routeRef.current = route;

  const go = useCallback(
    (next: Partial<MailRoute>, replace = false) => {
      const href = mailHref(workspace.slug, { ...routeRef.current, ...next });
      if (replace) window.history.replaceState(null, "", href);
      else window.history.pushState(null, "", href);
    },
    [workspace.slug],
  );

  // ── Bootstrap: accounts, labels, views, counts ────────────────────────────────────────────
  const [boot, setBoot] = useState<MailBootstrap | null>(null);
  const [bootFailed, setBootFailed] = useState(false);
  const bootRef = useRef<MailBootstrap | null>(null);
  bootRef.current = boot;

  const refreshBoot = useCallback(async () => {
    try {
      const next = await apiGet<MailBootstrap>("/api/mail/bootstrap");
      setBoot(next);
      setBootFailed(false);
      publishMailUnread(next.folders.inbox?.unread ?? 0);
      return next;
    } catch {
      if (!bootRef.current) setBootFailed(true);
      return null;
    }
  }, []);

  const bootTimer = useRef<number | null>(null);
  const scheduleBoot = useCallback(() => {
    if (bootTimer.current) window.clearTimeout(bootTimer.current);
    bootTimer.current = window.setTimeout(() => void refreshBoot(), 600);
  }, [refreshBoot]);

  useEffect(() => {
    void refreshBoot();
    return () => {
      if (bootTimer.current) window.clearTimeout(bootTimer.current);
    };
  }, [refreshBoot]);

  const accounts = boot?.accounts ?? [];
  const labels = boot?.labels ?? [];
  const views = boot?.views ?? [];

  // ── The view on screen: a saved one, or a folder/label's default, plus unsaved edits ─────
  const [layoutPref, setLayoutPref] = useState<LayoutPref>("list");
  useEffect(() => {
    const stored = readStorage(layoutKey(workspace.id));
    if (stored === "table" || stored === "list") setLayoutPref(stored);
  }, [workspace.id]);

  const locKey = JSON.stringify(route.loc);
  const base = useMemo<ViewState | null>(() => {
    if (!boot) return null;
    const b = baseView(route.loc, boot.views, route.account, DEFAULT_COLUMNS);
    return route.loc.kind === "view" ? b : { ...b, layout: layoutPref };
  }, [boot, locKey, route.account, layoutPref]);

  const [draft, setDraft] = useState<ViewState | null>(null);
  const [searchText, setSearchText] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [focusId, setFocusId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  useEffect(() => {
    setDraft(null);
    setSearchText("");
    setSelected(new Set());
    setCollapsed(new Set());
    setFocusId(null);
  }, [locKey]);

  const state = useMemo<ViewState | null>(() => {
    const s = draft ?? base;
    if (!s) return null;
    return { ...s, filter: { ...s.filter, accountId: route.account ?? s.filter.accountId } };
  }, [draft, base, route.account]);

  const dirty = !!(base && state && !sameView(normalised(base), normalised(state)));
  const edit = useCallback(
    (patch: Partial<ViewState>) => {
      if (state) setDraft({ ...state, ...patch });
    },
    [state],
  );

  // Search is just the filter's text, debounced so typing doesn't ask the server per key.
  useEffect(() => {
    const t = window.setTimeout(() => {
      setDraft((d) => {
        const s = d ?? base;
        if (!s || (s.filter.q ?? "") === searchText.trim()) return d;
        return { ...s, filter: { ...s.filter, q: searchText.trim() || undefined } };
      });
    }, 250);
    return () => window.clearTimeout(t);
  }, [searchText, base]);

  const setFilter = (filter: ViewFilter) => {
    if ((filter.accountId ?? null) !== (route.account ?? null))
      go({ account: filter.accountId ?? null }, true);
    edit({ filter });
  };

  const setLayout = (layout: LayoutPref) => {
    if (route.loc.kind === "view") edit({ layout });
    else {
      setLayoutPref(layout);
      writeStorage(layoutKey(workspace.id), layout);
    }
  };

  // ── Threads ───────────────────────────────────────────────────────────────────────────────
  const isDrafts = state?.filter.folder === "drafts";
  const query = useMemo(() => (state ? toQuery(state) : {}), [state]);
  const list = useThreads(query, !!state && !isDrafts);
  const serverRows = list.rows;
  const rowsRef = useRef<ThreadRow[]>([]);
  rowsRef.current = serverRows;

  const matchFilter = useMemo<ViewFilter | null>(
    // The server decides text and unread membership; a row you just read must not vanish.
    () => (state ? { ...state.filter, q: undefined, unread: undefined } : null),
    [state],
  );
  const visible = useMemo(
    () =>
      state && matchFilter
        ? sortRows(
            serverRows.filter((r) => matchesFilter(r, matchFilter)),
            state.sort,
          )
        : [],
    [serverRows, matchFilter, state],
  );
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  const flat = useMemo(
    () => (state ? flatten(groupRows(visible, state.group, { labels, accounts }), collapsed) : []),
    [visible, state, labels, accounts, collapsed],
  );
  const order = useMemo(
    () => flat.flatMap((r) => (r.kind === "thread" ? [r.thread.id] : [])),
    [flat],
  );
  const orderRef = useRef(order);
  orderRef.current = order;

  // ── Changing threads: optimistic, with an Undo for anything that moves them ───────────────
  const applyLocal = useCallback(
    (ids: string[], patch: ThreadPatch) => {
      const set = new Set(ids);
      list.setRows((rs) => rs.map((r) => (set.has(r.id) ? applyPatch(r, patch) : r)));
    },
    [list.setRows],
  );

  const send = useCallback((ids: string[], patch: ThreadPatch) => {
    return ids.length === 1
      ? apiPatch(`/api/mail/threads/${ids[0]}`, patch)
      : apiPost("/api/mail/threads/bulk", { ids, patch });
  }, []);

  const act = useCallback(
    (ids: string[], patch: ThreadPatch, options: { quiet?: boolean } = {}) => {
      const snapshot = rowsRef.current.filter((r) => ids.includes(r.id));
      if (!ids.length) return;
      const s = stateRef.current;
      // If the open conversation leaves the list, open its neighbour, as a good inbox does.
      const open = routeRef.current.thread;
      if (open && ids.includes(open) && s) {
        const row = snapshot.find((r) => r.id === open);
        const f = { ...s.filter, q: undefined, unread: undefined };
        if (row && !matchesFilter(applyPatch(row, patch), f)) {
          const next = neighbour(visibleRef.current, open);
          const sideBySide = !compactRef.current && s.layout === "list";
          go({ thread: sideBySide ? next : null }, true);
          if (next) setFocusId(next);
        }
      }
      applyLocal(ids, patch);
      setSelected(new Set());

      const undo = () => {
        for (const g of groupInverses(snapshot, patch)) {
          applyLocal(g.ids, g.patch);
          void send(g.ids, g.patch).then(scheduleBoot);
        }
        // Bring back rows that this view had dropped, in their place.
        list.setRows((rs) => {
          let next = rs;
          for (const row of snapshot) {
            const current = next.find((r) => r.id === row.id);
            next = insertSorted(next, current ?? row, s?.sort ?? "newest");
          }
          return next;
        });
      };

      send(ids, patch)
        .then(scheduleBoot)
        .catch((e) => {
          for (const g of groupInverses(snapshot, patch)) applyLocal(g.ids, g.patch);
          toast(e instanceof ApiError ? e.message : "That didn’t go through", { tone: "error" });
        });

      const moves =
        patch.inInbox !== undefined ||
        patch.trashed !== undefined ||
        patch.spam !== undefined ||
        patch.addLabelIds ||
        patch.removeLabelIds;
      if (!options.quiet && moves)
        toast(patchMessage(patch, ids.length), { action: { label: "Undo", onClick: undo } });
    },
    [applyLocal, go, scheduleBoot, send, toast, list.setRows],
  );

  const stateRef = useRef(state);
  stateRef.current = state;
  const compactRef = useRef(compact);
  compactRef.current = compact;

  const toggleLabel = useCallback(
    (ids: string[], labelId: string, add: boolean) =>
      act(ids, add ? { addLabelIds: [labelId] } : { removeLabelIds: [labelId] }, { quiet: true }),
    [act],
  );

  const createLabel = useCallback(
    async (name: string): Promise<LabelDTO | null> => {
      try {
        const color = LABEL_COLORS[Math.floor(Math.random() * LABEL_COLORS.length)]!;
        const res = await apiPost<{ label: LabelDTO }>("/api/mail/labels", { name, color });
        setBoot((b) => (b ? { ...b, labels: [...b.labels, res.label] } : b));
        return res.label;
      } catch (e) {
        toast(e instanceof ApiError ? e.message : "Couldn’t make that label", { tone: "error" });
        return null;
      }
    },
    [toast],
  );

  // A thread opened from the reader comes back fresh from the server (and read).
  const onLoaded = useCallback(
    (thread: ThreadRow) => {
      list.setRows((rs) => rs.map((r) => (r.id === thread.id ? thread : r)));
      scheduleBoot();
    },
    [list.setRows, scheduleBoot],
  );

  // ── Opening, replying ─────────────────────────────────────────────────────────────────────
  const openThread = useCallback(
    (id: string | null, replace = false) => {
      setFocusId(id);
      go({ thread: id }, replace);
    },
    [go],
  );

  const reply = useCallback((mode: ReplyMode, message: MessageDTO, thread: ThreadRow) => {
    if (!bootRef.current) return;
    openCompose(buildReply(mode, message, thread, bootRef.current.accounts));
  }, []);

  const openRow = route.thread ? (serverRows.find((r) => r.id === route.thread) ?? null) : null;
  const at = route.thread ? order.indexOf(route.thread) : -1;
  const navigateThreads = {
    prev: at > 0 ? () => openThread(order[at - 1]!, true) : null,
    next: at >= 0 && at < order.length - 1 ? () => openThread(order[at + 1]!, true) : null,
  };

  // ── Dialogs ───────────────────────────────────────────────────────────────────────────────
  const [labelDialog, setLabelDialog] = useState<{ open: boolean; label: LabelDTO | null }>({
    open: false,
    label: null,
  });
  const [viewDialog, setViewDialog] = useState<{ open: boolean; view: ViewDTO | null }>({
    open: false,
    view: null,
  });
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [railOpen, setRailOpen] = useState(false);
  const [labelPickerOpen, setLabelPickerOpen] = useState(false);
  const [draftsKey, setDraftsKey] = useState(0);
  const modal = labelDialog.open || viewDialog.open || accountsOpen || shortcutsOpen;
  const modalRef = useRef(modal);
  modalRef.current = modal;

  // The Google redirect lands back here with a note about how it went.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("connected");
    const failed = params.get("error");
    if (!connected && !failed) return;
    if (connected) toast(`${connected} is connected. Pulling in your mail…`, { tone: "success" });
    else toast("Couldn’t connect that account. Give it another try.", { tone: "error" });
    params.delete("connected");
    params.delete("error");
    const rest = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${rest ? `?${rest}` : ""}`);
  }, []);

  // ── Sync: now, and every minute while the tab is looking ──────────────────────────────────
  const [syncing, setSyncing] = useState(false);
  const syncingRef = useRef(false);
  const lastSync = useRef(0);
  const reloadRef = useRef(list.reload);
  reloadRef.current = list.reload;
  const accountIds = accounts.map((a) => a.id).join(",");

  const syncAll = useCallback(async () => {
    const ids = (bootRef.current?.accounts ?? []).map((a) => a.id);
    if (!ids.length || syncingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    lastSync.current = Date.now();
    const before = bootRef.current?.folders.inbox?.count ?? 0;
    try {
      const results = await Promise.allSettled(
        ids.map((id) => apiPost<{ synced: number }>(`/api/mail/accounts/${id}/sync`)),
      );
      const synced = results.reduce(
        (n, r) => n + (r.status === "fulfilled" ? (r.value?.synced ?? 0) : 0),
        0,
      );
      const next = await refreshBoot();
      if (synced > 0 || (next && next.folders.inbox?.count !== before)) await reloadRef.current();
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [refreshBoot]);

  useEffect(() => {
    if (!accountIds) return;
    void syncAll();
    const tick = window.setInterval(() => {
      if (document.visibilityState === "visible") void syncAll();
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
  }, [accountIds, syncAll]);

  // ── Live: the server tells us when mail arrives, so nothing waits for the next minute ─────
  useMailStream(workspace.id, (event) => {
    if ("threadId" in event && event.threadId) forgetThread(event.threadId);
    void refreshBoot().then(() => reloadRef.current());
    if (event.kind === "new") {
      const threadId = event.threadId;
      toast(`${event.from || "New mail"} · ${event.subject || "(no subject)"}`, {
        action: { label: "Open", onClick: () => openThread(threadId) },
      });
    }
  });

  // ── Keyboard ──────────────────────────────────────────────────────────────────────────────
  const searchRef = useRef<HTMLInputElement>(null);
  const goPending = useRef(0);

  const targetIds = useCallback((): string[] => {
    const sel = [...selectedRef.current];
    if (sel.length) return sel;
    const r = routeRef.current;
    return r.thread ? [r.thread] : focusRef.current ? [focusRef.current] : [];
  }, []);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const focusRef = useRef(focusId);
  focusRef.current = focusId;

  useEffect(() => {
    const move = (delta: 1 | -1) => {
      const ids = orderRef.current;
      if (!ids.length) return;
      const current = focusRef.current ?? routeRef.current.thread;
      const i = current ? ids.indexOf(current) : -1;
      const next = ids[Math.min(ids.length - 1, Math.max(0, i + delta))]!;
      setFocusId(next);
      if (routeRef.current.thread) go({ thread: next }, true);
    };
    const rowFor = (id: string) => rowsRef.current.find((r) => r.id === id);

    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || modalRef.current) return;
      if ((e.target as HTMLElement | null)?.closest?.("[role='dialog'], [role='menu']")) return;
      const key = e.key;
      const now = Date.now();
      if (goPending.current && now - goPending.current < 1200) {
        goPending.current = 0;
        const dest: Record<string, MailLocation> = {
          i: INBOX,
          s: { kind: "folder", folder: "starred" },
          t: { kind: "folder", folder: "sent" },
          d: { kind: "folder", folder: "drafts" },
          a: { kind: "folder", folder: "archive" },
        };
        const loc = dest[key.toLowerCase()];
        if (loc) {
          e.preventDefault();
          go({ loc, thread: null });
          return;
        }
      }
      const ids = targetIds();
      const first = ids[0] ? rowFor(ids[0]) : null;
      switch (key) {
        case "g":
          goPending.current = now;
          return;
        case "j":
          return move(1);
        case "k":
          return move(-1);
        case "Enter":
        case "o":
          if (focusRef.current && !routeRef.current.thread) {
            e.preventDefault();
            openThread(focusRef.current);
          }
          return;
        case "u":
        case "Escape":
          if (routeRef.current.thread) openThread(null, true);
          else if (selectedRef.current.size) setSelected(new Set());
          return;
        case "e":
          if (ids.length) act(ids, { inInbox: !(first?.inInbox ?? true) });
          return;
        case "#":
        case "Delete":
        case "Backspace":
          if (ids.length) act(ids, { trashed: !(first?.trashed ?? false) });
          return;
        case "s":
          if (ids.length) act(ids, { starred: !(first?.starred ?? false) }, { quiet: true });
          return;
        case "U":
          if (ids.length) act(ids, { unread: true }, { quiet: true });
          return;
        case "I":
          if (ids.length) act(ids, { unread: false }, { quiet: true });
          return;
        case "l":
          if (ids.length) {
            e.preventDefault();
            setLabelPickerOpen(true);
          }
          return;
        case "x":
          if (focusRef.current) {
            const id = focusRef.current;
            setSelected((s) => {
              const next = new Set(s);
              next.has(id) ? next.delete(id) : next.add(id);
              return next;
            });
          }
          return;
        case "c":
          e.preventDefault();
          openCompose({ accountId: routeRef.current.account ?? undefined });
          return;
        case "r":
        case "a":
        case "f":
          if (routeRef.current.thread) {
            e.preventDefault();
            window.dispatchEvent(
              new CustomEvent("easel:mail-reply", {
                detail: key === "r" ? "reply" : key === "a" ? "replyAll" : "forward",
              }),
            );
          }
          return;
        case "/":
          e.preventDefault();
          searchRef.current?.focus();
          return;
        case "?":
          e.preventDefault();
          setShortcutsOpen(true);
          return;
        default:
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [act, go, openThread, targetIds]);

  // ── Render ────────────────────────────────────────────────────────────────────────────────
  const shell = "flex h-[calc(100dvh-var(--topbar-height))] min-h-[420px] w-full overflow-hidden";

  if (bootFailed && !boot)
    return (
      <div className={shell}>
        <EmptyState
          title="Mail didn’t load"
          description="Something got in the way. It’s usually a blip."
          action={
            <Button variant="outline" onClick={() => void refreshBoot()}>
              Try again
            </Button>
          }
        />
      </div>
    );

  if (!boot || !state)
    return (
      <div className={shell}>
        <div className="hidden w-[232px] shrink-0 border-r border-[var(--border)] lg:block" />
        <div className="min-w-0 flex-1">
          <ListSkeleton rows={9} />
        </div>
      </div>
    );

  if (!boot.accounts.length)
    return (
      <div className={shell}>
        <div className="min-w-0 flex-1 overflow-y-auto">
          <Onboarding boot={boot} onAdded={() => void refreshBoot()} />
        </div>
      </div>
    );

  const locId = route.loc.kind === "folder" ? null : route.loc.id;
  const title =
    route.loc.kind === "folder"
      ? FOLDER_LABELS[route.loc.folder]
      : route.loc.kind === "view"
        ? (views.find((v) => v.id === locId)?.name ?? "View")
        : (labels.find((l) => l.id === locId)?.name ?? "Label");
  const activeAccount = route.account ? accounts.find((a) => a.id === route.account) : null;
  const savedView = route.loc.kind === "view" ? (views.find((v) => v.id === locId) ?? null) : null;

  const sideBySide = !compact && state.layout === "list";
  const showReader = !!route.thread;
  const hideList = compact && showReader;

  const collection: CollectionProps = {
    rows: flat,
    labels,
    accounts,
    activeId: route.thread,
    focusId,
    selected,
    folder: state.filter.folder,
    onOpen: (id) => openThread(id),
    onToggleSelect: (id) =>
      setSelected((s) => {
        const next = new Set(s);
        next.has(id) ? next.delete(id) : next.add(id);
        return next;
      }),
    onAct: act,
    onHover: prefetchThread,
    onToggleGroup: (key) =>
      setCollapsed((c) => {
        const next = new Set(c);
        next.has(key) ? next.delete(key) : next.add(key);
        return next;
      }),
    onNearEnd: () => void list.loadMore(),
    loadingMore: list.loadingMore,
    onToggleLabel: toggleLabel,
    onCreateLabel: createLabel,
  };

  const filtered =
    dirty ||
    !!(state.filter.q ?? "").trim() ||
    !!state.filter.labelIds?.length ||
    !!state.filter.unread;
  const searching = !!(state.filter.q ?? "").trim();
  const targetRows = rowsRef.current.filter((r) => targetIds().includes(r.id));

  const content = isDrafts ? (
    <DraftsList
      accounts={accounts}
      refreshKey={draftsKey}
      onChanged={() => {
        scheduleBoot();
      }}
    />
  ) : list.loading ? (
    <ListSkeleton rows={9} />
  ) : list.failed ? (
    <EmptyState
      title="Couldn’t load this list"
      action={
        <Button variant="outline" onClick={() => void list.retry()}>
          Try again
        </Button>
      }
    />
  ) : !visible.length ? (
    <NothingHere
      folder={route.loc.kind === "folder" ? route.loc.folder : "other"}
      filtered={filtered && route.loc.kind !== "folder" ? false : filtered}
      searching={searching}
      onClear={() => {
        setSearchText("");
        setDraft(null);
        if (route.account) go({ account: null }, true);
      }}
    />
  ) : state.layout === "table" && !mobile ? (
    <ThreadTable {...collection} columns={state.columns} />
  ) : (
    <ThreadList {...collection} />
  );

  const reader = route.thread ? (
    <Reader
      key={route.thread}
      threadId={route.thread}
      row={openRow}
      labels={labels}
      accounts={accounts}
      onAct={act}
      onToggleLabel={toggleLabel}
      onCreateLabel={createLabel}
      onClose={() => openThread(null, true)}
      onReply={reply}
      onLoaded={onLoaded}
      onNavigate={navigateThreads}
      closeIcon={compact ? "back" : "close"}
    />
  ) : null;

  const rail = (
    <MailRail
      boot={boot}
      loc={route.loc}
      account={route.account}
      syncing={syncing}
      onNavigate={(loc) => {
        setRailOpen(false);
        go({ loc, thread: null });
      }}
      onAccount={(id) => go({ account: id, thread: null }, true)}
      onNewView={() => setViewDialog({ open: true, view: null })}
      onEditView={(view) => setViewDialog({ open: true, view })}
      onNewLabel={() => setLabelDialog({ open: true, label: null })}
      onEditLabel={(label) => setLabelDialog({ open: true, label })}
      onAccounts={() => setAccountsOpen(true)}
      onShortcuts={() => setShortcutsOpen(true)}
    />
  );

  const bulk = selected.size > 0;

  return (
    <div className={shell}>
      {!compact ? (
        <aside className="w-[232px] shrink-0 border-r border-[var(--border)]">{rail}</aside>
      ) : null}
      {compact && railOpen ? (
        <div className="fixed inset-0 z-30 flex">
          <button
            type="button"
            aria-label="Close menu"
            className="easel-overlay absolute inset-0 bg-[var(--bg-overlay)]"
            onClick={() => setRailOpen(false)}
          />
          <aside className="easel-drawer relative h-full w-[272px] max-w-[85vw] bg-[var(--bg-primary)] shadow-[var(--shadow-popover)]">
            {rail}
          </aside>
        </div>
      ) : null}

      <section className="flex min-w-0 flex-1 flex-col">
        {hideList ? (
          <div className="min-h-0 flex-1">{reader}</div>
        ) : (
          <>
            <header className="flex h-12 shrink-0 items-center gap-2 border-b border-[var(--border)] px-3">
              {compact ? (
                <Tooltip label="Menu">
                  <button
                    type="button"
                    aria-label="Mail menu"
                    onClick={() => setRailOpen(true)}
                    className="easel-hover flex h-8 w-8 items-center justify-center rounded-[6px] hover:bg-[var(--bg-hover)]"
                  >
                    <MenuIcon size={17} />
                  </button>
                </Tooltip>
              ) : null}
              {bulk ? (
                <div className="easel-fade flex min-w-0 flex-1 items-center gap-1">
                  <button
                    type="button"
                    aria-label="Clear selection"
                    onClick={() => setSelected(new Set())}
                    className="easel-hover flex h-7 w-7 items-center justify-center rounded-[6px] hover:bg-[var(--bg-hover)]"
                  >
                    <X size={15} />
                  </button>
                  <span className="mr-2 text-[14px] font-medium">{selected.size} selected</span>
                  <Button
                    size="sm"
                    variant="subtle"
                    onClick={() => act([...selected], { inInbox: false })}
                  >
                    <Archive size={14} /> Archive
                  </Button>
                  <Button
                    size="sm"
                    variant="subtle"
                    onClick={() => act([...selected], { trashed: true })}
                  >
                    <Trash2 size={14} /> Trash
                  </Button>
                  <Button
                    size="sm"
                    variant="subtle"
                    onClick={() => act([...selected], { unread: false }, { quiet: true })}
                  >
                    <Check size={14} /> Mark read
                  </Button>
                  <LabelPicker
                    labels={labels}
                    threads={targetRows}
                    onToggle={(id, add) => toggleLabel([...selected], id, add)}
                    onCreate={createLabel}
                    open={labelPickerOpen}
                    onOpenChange={setLabelPickerOpen}
                  >
                    <Button size="sm" variant="subtle">
                      <Tag size={14} /> Label
                    </Button>
                  </LabelPicker>
                </div>
              ) : (
                <>
                  <div className="min-w-0">
                    <h1 className="truncate text-[16px] font-semibold leading-tight">{title}</h1>
                    {activeAccount ? (
                      <p className="truncate text-[12px] leading-tight text-[var(--text-tertiary)]">
                        {activeAccount.address}
                      </p>
                    ) : null}
                  </div>
                  {syncing ? (
                    <span className="flex items-center gap-1 text-[12px] text-[var(--text-tertiary)]">
                      <Loader2 size={12} className="easel-spin" /> Syncing…
                    </span>
                  ) : null}
                  <div className="ml-auto flex items-center gap-1">
                    {!isDrafts ? (
                      <>
                        <SearchBox
                          value={searchText}
                          onChange={setSearchText}
                          inputRef={searchRef}
                        />
                        {!mobile ? (
                          <LayoutToggle layout={state.layout} onChange={setLayout} />
                        ) : null}
                        <SortMenu sort={state.sort} onChange={(sort) => edit({ sort })} />
                        <GroupMenu group={state.group} onChange={(group) => edit({ group })} />
                        {state.layout === "table" && !mobile ? (
                          <ColumnsMenu
                            columns={state.columns}
                            onChange={(columns: TableColumn[]) => edit({ columns })}
                          />
                        ) : null}
                      </>
                    ) : null}
                    {!compact ? null : (
                      <Button
                        size="icon"
                        variant="primary"
                        aria-label="Compose"
                        onClick={() => openCompose()}
                      >
                        <PenLine size={15} />
                      </Button>
                    )}
                  </div>
                </>
              )}
            </header>

            {!isDrafts ? (
              <FilterBar
                state={state}
                labels={labels}
                accounts={accounts}
                dirty={dirty}
                isSavedView={!!savedView}
                onFilter={setFilter}
                onReset={() => {
                  setDraft(null);
                  setSearchText("");
                }}
                onSave={() => setViewDialog({ open: true, view: savedView })}
              />
            ) : null}

            <div className="relative flex min-h-0 flex-1">
              <div
                className={cn(
                  "flex min-h-0 min-w-0 flex-col",
                  sideBySide ? "shrink-0 border-r border-[var(--border)]" : "flex-1",
                )}
                style={sideBySide ? { width: `min(${LIST_WIDTH}px, 42%)` } : undefined}
              >
                {content}
              </div>
              {sideBySide ? (
                <div className="min-w-0 flex-1">
                  {reader ?? (
                    <div className="flex h-full flex-col items-center justify-center gap-2 text-[var(--text-tertiary)]">
                      <span className="text-[13px]">Pick a conversation to read it here.</span>
                      <span className="text-[12px]">
                        <kbd className="rounded border border-[var(--border-strong)] px-1">J</kbd>{" "}
                        <kbd className="rounded border border-[var(--border-strong)] px-1">K</kbd>{" "}
                        to move,{" "}
                        <kbd className="rounded border border-[var(--border-strong)] px-1">?</kbd>{" "}
                        for more
                      </span>
                    </div>
                  )}
                </div>
              ) : reader ? (
                <div className="easel-slide-in absolute inset-y-0 right-0 z-10 w-[min(640px,100%)] border-l border-[var(--border)] shadow-[var(--shadow-popover)]">
                  {reader}
                </div>
              ) : null}
            </div>
          </>
        )}
      </section>

      <LabelDialog
        open={labelDialog.open}
        label={labelDialog.label}
        ai={boot.ai}
        onClose={() => setLabelDialog((d) => ({ ...d, open: false }))}
        onSaved={() => void refreshBoot()}
        onDeleted={(id) => {
          if (route.loc.kind === "label" && route.loc.id === id)
            go({ loc: INBOX, thread: null }, true);
          void refreshBoot();
          void list.reload();
        }}
      />
      <ViewDialog
        open={viewDialog.open}
        view={viewDialog.view}
        initial={
          viewDialog.view
            ? baseView({ kind: "view", id: viewDialog.view.id }, views, null, DEFAULT_COLUMNS)
            : state
        }
        labels={labels}
        accounts={accounts}
        onClose={() => setViewDialog((d) => ({ ...d, open: false }))}
        onSaved={(view) => {
          void refreshBoot();
          setDraft(null);
          go({ loc: { kind: "view", id: view.id }, thread: null });
        }}
        onDeleted={(id) => {
          if (route.loc.kind === "view" && route.loc.id === id)
            go({ loc: INBOX, thread: null }, true);
          void refreshBoot();
        }}
      />
      <AccountsDialog
        open={accountsOpen}
        boot={boot}
        onClose={() => setAccountsOpen(false)}
        onChanged={() => {
          void refreshBoot().then(() => list.reload());
        }}
      />
      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      <ComposeHost
        accounts={accounts}
        snippets={boot.snippets}
        labels={labels}
        onSent={() => {
          scheduleBoot();
          void list.reload();
        }}
        onDraftsChanged={() => {
          scheduleBoot();
          setDraftsKey((k) => k + 1);
        }}
      />
    </div>
  );
}
