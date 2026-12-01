"use client";

import { DatabaseSurface } from "@/database/database-surface";
import type { DatabaseStore } from "@/database/store";
import type { FilterGroup, ViewDTO } from "@/database/types";
import { cn } from "@/lib/cn";
import { ApiError, apiGet, apiPost } from "@/lib/fetcher";
import type { LabelDTO, MailBootstrap } from "@/lib/mail/types";
import { shortDate } from "@/lib/mail/ui";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { AlertTriangle, ArrowRight, Hourglass, Mail, SquarePen } from "@/ui/icons";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccountsDialog } from "./accounts-dialog";
import { openCompose } from "./compose/compose-store";
import { Onboarding } from "./empty";
import { LabelDialog } from "./label-dialog";
import { MailRail } from "./rail";
import { ShortcutsDialog } from "./shortcuts-dialog";
import { publishMailBootstrap } from "./unread";
import { useMailStream } from "./use-mail-stream";

const SYNC_EVERY_MS = 60_000;

const isTypingTarget = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName));
const SHELL = "flex h-[calc(100dvh-var(--topbar-height))] min-h-[420px] w-full overflow-hidden";

/**
 * Mail: a polished frame around the member's Mail database. Every email is a page; the views,
 * filters, sorts, groups and colours are the database's own (the same toolbar, the same table,
 * board and calendar as everywhere else in Easel). The rail adds what a mailbox needs on top:
 * composing, the mailboxes mail comes from, labels, and keeping everything in sync.
 */
export function MailScreen() {
  const router = useRouter();
  const { toast } = useToast();
  const [boot, setBoot] = useState<MailBootstrap | null>(null);
  const [bootFailed, setBootFailed] = useState<string | null>(null);
  const bootRef = useRef<MailBootstrap | null>(null);
  bootRef.current = boot;

  const refreshBoot = useCallback(async () => {
    try {
      const next = await apiGet<MailBootstrap>("/api/mail/bootstrap?setup=1");
      setBoot(next);
      setBootFailed(null);
      publishMailBootstrap(next);
      return next;
    } catch (e) {
      setBootFailed(e instanceof ApiError ? e.message : "Mail couldn’t be loaded");
      return null;
    }
  }, []);

  useEffect(() => {
    void refreshBoot();
  }, [refreshBoot]);

  // The Google / Microsoft redirect lands back here with a note about how it went.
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
  }, [toast]);

  // ── The database, driven from the rail ───────────────────────────────────────────────────
  const storeRef = useRef<DatabaseStore | null>(null);
  const [views, setViews] = useState<ViewDTO[]>([]);
  const [viewId, setViewId] = useState<string | null>(null);
  const [quick, setQuick] = useState<{ source: string | null; label: string | null }>({
    source: null,
    label: null,
  });
  const quickRef = useRef(quick);
  quickRef.current = quick;

  const onStore = useCallback((store: DatabaseStore) => {
    setViews(store.container?.views ?? []);
    setViewId((prev) => {
      // Picking a view from the database's own tabs drops the rail's quick filter.
      if (prev && store.viewId && prev !== store.viewId) setQuick({ source: null, label: null });
      return store.viewId ?? null;
    });
    // The quick filter was cleared in the toolbar ("Reset"): the rail follows.
    if (!store.localState.filter && (quickRef.current.source || quickRef.current.label))
      setQuick({ source: null, label: null });
  }, []);

  const applyQuick = useCallback((next: { source: string | null; label: string | null }) => {
    const store = storeRef.current;
    const b = bootRef.current;
    if (!store?.view || !b?.database) return;
    setQuick(next);
    const extra: FilterGroup["conditions"] = [];
    if (next.source && b.database.sources[next.source])
      extra.push({
        property: b.database.props.source,
        operator: "is",
        value: b.database.sources[next.source],
      });
    if (next.label)
      extra.push({ property: b.database.props.labels, operator: "contains", value: next.label });
    const base = store.view.filter;
    store.setLocalState((s) => ({
      ...s,
      filter: extra.length
        ? { op: "and", conditions: [...(base?.conditions.length ? [base] : []), ...extra] }
        : undefined,
    }));
  }, []);

  const showView = useCallback((id: string) => {
    const store = storeRef.current;
    if (!store) return;
    setQuick({ source: null, label: null });
    store.setLocalState((s) => ({ ...s, filter: undefined }));
    store.setViewId(id);
  }, []);

  const addView = useCallback(async () => {
    const b = bootRef.current;
    if (!b?.database) return;
    try {
      const res = await apiPost<{ view: ViewDTO }>(`/api/databases/${b.database.id}/views`, {
        layout: "table",
      });
      await storeRef.current?.refresh();
      storeRef.current?.setViewId(res.view.id);
      toast("New view added. Shape it with the filter, sort and group buttons above the table.");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t add a view", { tone: "error" });
    }
  }, [toast]);

  const reloadRows = useCallback(() => {
    void storeRef.current?.reloadRows();
  }, []);

  // ── Keeping up with mail: sync now and every minute, and listen for pushes ────────────────
  const [syncing, setSyncing] = useState(false);
  const syncingRef = useRef(false);
  const lastSync = useRef(0);
  const syncAll = useCallback(async () => {
    const ids = (bootRef.current?.accounts ?? [])
      .filter((a) => a.status === "active" && a.kind !== "worker" && a.kind !== "retired")
      .map((a) => a.id);
    if (syncingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    lastSync.current = Date.now();
    try {
      await Promise.allSettled(ids.map((id) => apiPost(`/api/mail/accounts/${id}/sync`)));
      await refreshBoot();
      reloadRows();
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [refreshBoot, reloadRows]);

  const accountKey = (boot?.accounts ?? []).map((a) => a.id).join(",");
  useEffect(() => {
    if (!accountKey) return;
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
  }, [accountKey, syncAll]);

  useMailStream(boot?.database?.workspaceId ?? "", (event) => {
    reloadRows();
    void refreshBoot();
    if (event.kind === "new")
      toast(`${event.from || "New mail"} · ${event.subject || "(no subject)"}`);
  });

  useEffect(() => {
    const changed = () => {
      reloadRows();
      void refreshBoot();
    };
    window.addEventListener("easel:mail-changed", changed);
    return () => window.removeEventListener("easel:mail-changed", changed);
  }, [reloadRows, refreshBoot]);

  // ── Dialogs and keys ─────────────────────────────────────────────────────────────────────
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [labelDialog, setLabelDialog] = useState<{ open: boolean; label: LabelDTO | null }>({
    open: false,
    label: null,
  });
  const compose = useCallback(() => {
    const active = bootRef.current?.accounts.filter((a) => a.status === "active");
    if (!active?.length) {
      setAccountsOpen(true);
      return;
    }
    openCompose();
  }, []);

  useEffect(() => {
    let pendingG = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      if (document.querySelector("[role=dialog]")) return;
      const viewNamed = (name: RegExp) => views.find((v) => name.test(v.name));
      if (pendingG && Date.now() - pendingG < 1200) {
        pendingG = 0;
        const target =
          e.key === "i"
            ? viewNamed(/^inbox$/i)
            : e.key === "s"
              ? viewNamed(/^(starred|sent)$/i)
              : e.key === "d"
                ? viewNamed(/^drafts$/i)
                : e.key === "a"
                  ? viewNamed(/^all mail$/i)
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

  const pending = useMemo(
    () => (boot?.accounts ?? []).filter((a) => a.status === "pending"),
    [boot?.accounts],
  );
  const broken = useMemo(
    () =>
      (boot?.accounts ?? []).filter(
        (a) => a.status === "active" && (a.syncState === "needs_reauth" || a.syncState === "error"),
      ),
    [boot?.accounts],
  );

  // ── States before the database ───────────────────────────────────────────────────────────
  if (bootFailed && !boot)
    return (
      <div className={cn(SHELL, "items-center justify-center")}>
        <EmptyState
          icon={<AlertTriangle size={18} />}
          title="Mail couldn’t be loaded"
          description={bootFailed}
          action={
            <Button size="sm" variant="outline" onClick={() => void refreshBoot()}>
              Try again
            </Button>
          }
        />
      </div>
    );

  if (!boot)
    return (
      <div className={SHELL}>
        <div className="hidden w-[240px] shrink-0 border-r border-[var(--border)] p-3 md:block">
          <Skeleton className="h-8 w-full" />
          <div className="mt-6 space-y-2">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-5" style={{ width: `${70 - i * 6}%` }} />
            ))}
          </div>
        </div>
        <div className="min-w-0 flex-1 px-6 py-8 md:px-12">
          <Skeleton className="h-9 w-40" />
          <Skeleton className="mt-6 h-7 w-[60%]" />
          <div className="mt-4 space-y-2">
            {[0, 1, 2, 3, 4, 5, 6].map((i) => (
              <Skeleton key={i} className="h-8 w-full" />
            ))}
          </div>
        </div>
      </div>
    );

  if (!boot.atHome && boot.database)
    return (
      <div className={cn(SHELL, "items-center justify-center px-6")}>
        <div className="easel-fade w-full max-w-[460px] rounded-[12px] border border-[var(--border)] p-6">
          <span className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-[var(--accent-bg)] text-[var(--accent-text)]">
            <Mail size={20} />
          </span>
          <h1 className="mt-4 text-[20px] font-semibold">
            Your mail lives in {boot.database.workspaceName}
          </h1>
          <p className="mt-1 text-[14px] leading-relaxed text-[var(--text-secondary)]">
            Mail follows you, not the workspace: it’s the same inbox wherever you open it, kept in
            one Mail database in your home workspace.
          </p>
          <Button
            className="mt-5"
            variant="primary"
            onClick={() => router.push(`/w/${boot.database!.workspaceSlug}/mail`)}
          >
            Open Mail <ArrowRight size={14} />
          </Button>
        </div>
      </div>
    );

  const noAccounts = boot.accounts.length === 0;
  const databaseHref = boot.database ? `/${boot.database.id}` : null;

  return (
    <div className={SHELL}>
      <MailRail
        boot={boot}
        views={views}
        activeViewId={viewId}
        activeSource={quick.source}
        activeLabel={quick.label}
        syncing={syncing}
        onCompose={compose}
        onView={showView}
        onSource={(source) => applyQuick({ ...quick, source })}
        onLabel={(label) => applyQuick({ ...quick, label })}
        onAddView={() => void addView()}
        onNewLabel={() => setLabelDialog({ open: true, label: null })}
        onEditLabel={(label) => setLabelDialog({ open: true, label })}
        onAccounts={() => setAccountsOpen(true)}
        onSync={() => void syncAll()}
        onShortcuts={() => setShortcutsOpen(true)}
        databaseHref={databaseHref}
      />

      <main className="min-w-0 flex-1 overflow-y-auto" data-mail-main>
        {noAccounts && !pending.length ? (
          <Onboarding boot={boot} onAdded={() => void refreshBoot()} />
        ) : (
          <div className="mx-auto w-full max-w-[1280px] px-4 pb-24 pt-6 md:px-10">
            {/* A page header, as a database page has one */}
            <header className="mb-4 flex items-end gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2.5">
                  <span className="text-[30px] leading-none" aria-hidden>
                    ✉️
                  </span>
                  <h1 className="truncate text-[30px] font-bold leading-tight tracking-[-0.01em]">
                    Mail
                  </h1>
                </div>
                <p className="mt-1.5 text-[13px] text-[var(--text-tertiary)]">
                  {boot.folders.inbox.unread
                    ? `${boot.folders.inbox.unread} unread in your inbox`
                    : "You’re all caught up"}
                  {lastSyncLine(boot)}
                </p>
              </div>
              <Button variant="primary" size="sm" className="md:hidden" onClick={compose}>
                <SquarePen size={14} /> New
              </Button>
            </header>

            {pending.map((a) => (
              <Banner key={a.id} icon={<Hourglass size={15} />}>
                <strong className="font-medium">{a.address}</strong> is waiting for a platform admin
                to approve it. Once it is, mail sent to it lands here and you can write from it.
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
                      <a href={`/api/mail/${a.kind === "outlook" ? "outlook" : "google"}/connect`}>
                        Reconnect
                      </a>
                    </Button>
                  ) : (
                    <Button size="xs" variant="outline" onClick={() => setAccountsOpen(true)}>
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

            {boot.database ? (
              <DatabaseSurface
                key={boot.database.id}
                databaseId={boot.database.id}
                storeRef={storeRef}
                onStore={onStore}
                rowNoun={{ one: "email", many: "emails" }}
              />
            ) : (
              <EmptyState
                icon={<Mail size={18} />}
                title="Setting up your Mail database…"
                description="Every email becomes a page you can filter, sort, group and colour."
              />
            )}
          </div>
        )}
      </main>

      <AccountsDialog
        open={accountsOpen}
        boot={boot}
        onClose={() => setAccountsOpen(false)}
        onChanged={() => void refreshBoot().then(reloadRows)}
      />
      <LabelDialog
        open={labelDialog.open}
        label={labelDialog.label}
        ai={boot.ai}
        onClose={() => setLabelDialog({ open: false, label: null })}
        onSaved={() => {
          setLabelDialog({ open: false, label: null });
          void refreshBoot();
          void storeRef.current?.refresh();
        }}
        onDeleted={(id) => {
          setLabelDialog({ open: false, label: null });
          if (quick.label === id) applyQuick({ ...quick, label: null });
          void refreshBoot();
          void storeRef.current?.refresh();
        }}
      />
      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}

function lastSyncLine(boot: MailBootstrap): string {
  const times = boot.accounts
    .filter((a) => a.kind !== "worker" && a.lastSyncedAt)
    .map((a) => a.lastSyncedAt!)
    .sort();
  const last = times[times.length - 1];
  return last ? ` · checked ${shortDate(last)}` : "";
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
        "mb-3 flex items-center gap-2.5 rounded-[8px] px-3 py-2 text-[13px]",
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
