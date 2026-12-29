"use client";

import { clearOfflineDocs } from "@/editor/collab/offline-store";
import { cn } from "@/lib/cn";
import { desktop } from "@/lib/desktop";
import { apiGet, apiPost } from "@/lib/fetcher";
import { formatCombo, isMac } from "@/lib/keyboard";
import { type SwitcherWorkspace, pausedNote, roleLabel } from "@/lib/membership-labels";
import type { MenuInput } from "@/lib/menu-entries";
import { workspacePath } from "@/lib/paths";
import type { MyProfile, PersonStatus } from "@/lib/profile";
import { clearMailCache } from "@/ui/mail/boot-cache";
import { clearChatDrafts } from "@/ui/chat/drafts-storage";
import { forgetPushHere } from "@/ui/chat/notifications";
import { useOptionalChat } from "@/ui/chat/store";
import {
  ArrowLeftRight,
  Check,
  ChevronsUpDown,
  Clock,
  Keyboard,
  LayoutTemplate,
  Link2,
  LogOut,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  SmilePlus,
  Sparkles,
  Sun,
  Trash2,
  UserPlus,
  Users,
} from "@/ui/icons";
import { StatusLine } from "@/ui/profile/bits";
import { openStatusDialog } from "@/ui/profile/status-dialog-host";
import type { DesktopAccount, DesktopSettingsInfo } from "@easel/desktop-bridge";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { type ReactElement, type ReactNode, useEffect, useRef, useState } from "react";
import { Avatar } from "../avatar";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "../context-menu";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "../menu";
import { ContextMenuEntries } from "../menu-entries";
import { ShowGettingStartedItem } from "../onboarding/getting-started";
import {
  type MyRequest,
  type PlatformNotice,
  REQUEST_WORKSPACE_EVENT,
  openRequestWorkspace,
  parsePayload,
  useTenancyStatus,
} from "../onboarding/tenancy-status";
import { WorkspaceIcon } from "../onboarding/workspace-icon";
import { Skeleton } from "../skeleton";
import { useToast } from "../toast";
import { useLatch } from "../use-latch";
import { useLinkActions } from "./page-actions";
import { type Theme, useTheme, useWorkspace } from "./providers";
import { openShortcutsHelp } from "./shortcuts-help";
import { prefetchWorkspace, switchWorkspace } from "./workspace-switch";

// The menu's dialogs load the first time they open, not with the sidebar.
const loadRequestDialogs = () => import("../onboarding/request-dialog");
const RequestWorkspaceDialog = dynamic(
  () => loadRequestDialogs().then((m) => m.RequestWorkspaceDialog),
  { ssr: false },
);
const RequestDetailsDialog = dynamic(
  () => loadRequestDialogs().then((m) => m.RequestDetailsDialog),
  { ssr: false },
);
const ConnectAgentDialog = dynamic(
  () => import("./connect-agent/connect-agent").then((m) => m.ConnectAgentDialog),
  { ssr: false },
);

/** The request dialog's RequestWorkspaceHost, mounting the dialog once it is first asked for. */
function RequestWorkspaceHost() {
  const [open, setOpen] = useState(false);
  const mounted = useLatch(open);
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(REQUEST_WORKSPACE_EVENT, onOpen);
    return () => window.removeEventListener(REQUEST_WORKSPACE_EVENT, onOpen);
  }, []);
  return mounted ? <RequestWorkspaceDialog open={open} onOpenChange={setOpen} /> : null;
}

export { WorkspaceIcon };

const openSettingsTab = (tab = "") =>
  window.dispatchEvent(new CustomEvent("easel:open-settings", { detail: tab }));

async function logOut() {
  const app = desktop()?.settings;
  if (app) {
    // Easel Desktop ends the session and forgets the account, then shows the next one.
    const info = await app.get().catch(() => null);
    if (info?.activeAccountId) {
      app.signOutAccount(info.activeAccountId);
      return;
    }
  }
  try {
    // This browser stops getting pushes for whoever is signing out.
    await forgetPushHere();
    await apiPost("/api/auth/logout");
  } catch {
  } finally {
    await clearOfflineDocs().catch(() => {});
    clearChatDrafts();
    clearMailCache();
    window.location.assign("/login");
  }
}

const THEMES: { value: Theme; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "amoled", label: "AMOLED" },
];

const switchCombo = (n: number) => `mod+alt+${n}`;

let workspacesCache: SwitcherWorkspace[] | null = null;
let memberCountCache: { id: string; count: number } | null = null;

function useWorkspaceList(active: boolean) {
  const [list, setList] = useState<SwitcherWorkspace[] | null>(workspacesCache);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!active) return;
    let live = true;
    setFailed(false);
    apiGet<{ workspaces?: SwitcherWorkspace[] }>("/api/me")
      .then((me) => {
        workspacesCache = me.workspaces ?? [];
        if (live) setList(workspacesCache);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [active, attempt]);
  // Keeps the menu open (Radix passes the select event) so the result shows where it failed.
  const retry = (event?: Event) => {
    event?.preventDefault();
    setAttempt((n) => n + 1);
  };
  return { list, failed, retry };
}

function useMemberCount(active: boolean, workspaceId: string) {
  const cached = memberCountCache?.id === workspaceId ? memberCountCache.count : null;
  const [count, setCount] = useState<number | null>(cached);
  useEffect(() => {
    if (!active) return;
    let live = true;
    apiGet<{ users: { guest: boolean; status?: string }[] }>("/api/members")
      .then((r) => {
        const n = r.users.filter((u) => !u.guest && (u.status ?? "active") === "active").length;
        memberCountCache = { id: workspaceId, count: n };
        if (live) setCount(n);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [active, workspaceId]);
  return count;
}

/**
 * Easel Desktop's signed-in accounts, for the menu's sections (null on the web, and in apps
 * from before Desktop settings). Asks the app for fresh names and workspaces each time the
 * menu opens; they arrive while it's open.
 */
function useDesktopAccounts(open: boolean): DesktopSettingsInfo | null {
  const app = desktop()?.settings;
  const [info, setInfo] = useState<DesktopSettingsInfo | null>(null);
  useEffect(() => {
    if (!app) return;
    let live = true;
    void app.get().then((next) => live && setInfo(next));
    const off = app.onChange((next) => setInfo(next));
    return () => {
      live = false;
      off();
    };
  }, [app]);
  useEffect(() => {
    if (open) app?.refreshAccounts?.();
  }, [open, app]);
  return info;
}

/**
 * What ⌘⌥1…9 open, in order. On the web: this account's workspaces. In Easel Desktop (one
 * that lists workspaces): every account's, in the app's order, an account it can't list yet
 * counting as one; the app's menu holds the shortcuts there. In an app too old for that, the
 * shortcuts flick between accounts, so workspaces show none.
 */
function shortcutSlots(
  list: SwitcherWorkspace[] | null,
  accounts: DesktopSettingsInfo | null,
): ((accountId: string | null, slug: string | null) => number) | null {
  if (!desktop()) {
    return (_accountId, slug) => (list ?? []).findIndex((w) => w.slug === slug);
  }
  if (!accounts || !desktop()?.settings?.openAccount) return null;
  const slots: string[] = [];
  for (const a of accounts.accounts) {
    if (a.expired || !a.workspaces?.length) slots.push(`${a.id}:`);
    else for (const w of a.workspaces) slots.push(`${a.id}:${w.slug}`);
  }
  return (accountId, slug) => slots.indexOf(`${accountId}:${slug ?? ""}`);
}

/**
 * The compact account row at the top of the sidebar: workspace and avatar on one line, opening
 * a Notion-style popover with the workspace, quick actions, every workspace and the account.
 */
export function AccountMenu({
  mobile = false,
  side = "top",
}: {
  mobile?: boolean;
  /** Where its menu opens: below it at the top of the sidebar, above it at the foot. */
  side?: "top" | "bottom";
}) {
  const { user, workspace } = useWorkspace();
  const { preference, setTheme } = useTheme();
  const router = useRouter();
  const routerRef = useRef(router);
  routerRef.current = router;
  const [open, setOpen] = useState(false);
  const { list, failed, retry } = useWorkspaceList(open);
  const chat = useOptionalChat();
  // Your status, as chat knows it, then as the server says once the menu has been opened.
  const [fetchedStatus, setFetchedStatus] = useState<PersonStatus | null | undefined>(undefined);
  useEffect(() => {
    if (!open) return;
    let live = true;
    apiGet<MyProfile>("/api/me/profile")
      .then((res) => live && setFetchedStatus(res.status))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [open]);
  const myStatus = chat?.people[user.id]?.status ?? fetchedStatus ?? null;
  const members = useMemberCount(open, workspace.id);
  const accounts = useDesktopAccounts(open);
  const app = desktop()?.settings;
  const others = accounts?.accounts.filter((a) => a.id !== accounts.activeAccountId) ?? [];
  const me = accounts?.accounts.find((a) => a.id === accounts.activeAccountId) ?? null;
  const slot = shortcutSlots(list, accounts);
  const shortcutFor = (accountId: string | null, slug: string | null) => {
    const n = slot && !mobile ? slot(accountId, slug) : -1;
    return n >= 0 && n < 9 ? switchCombo(n + 1) : null;
  };
  const switchTo = (w: SwitcherWorkspace) => switchWorkspace(router, w.slug);
  const guest = user.role === "guest";
  const status = useTenancyStatus();
  const [details, setDetails] = useState<MyRequest | null>(null);
  const [filter, setFilter] = useState("");
  const [connectOpen, setConnectOpen] = useState(false);
  useTenancySignals(status, setDetails);
  const connectMounted = useLatch(connectOpen);
  const detailsMounted = useLatch(details !== null);
  const pendingRequests = status?.requests.filter((r) => r.status === "pending") ?? [];
  const reviewCount = status?.platformAdmin ? (status.pendingReview ?? 0) : 0;
  const many = (list?.length ?? 0) > 8;
  const shown =
    list && many && filter.trim()
      ? list.filter((w) =>
          `${w.name} ${w.slug}`.toLowerCase().includes(filter.trim().toLowerCase()),
        )
      : list;

  useEffect(() => {
    // In Easel Desktop the app's menu holds these (across every account).
    if (desktop()) return;
    const onKey = (e: KeyboardEvent) => {
      const modDown = isMac ? e.metaKey : e.ctrlKey;
      if (!modDown || !e.altKey || e.shiftKey) return;
      const n = /^Digit([1-9])$/.exec(e.code)?.[1];
      if (!n) return;
      const target = (workspacesCache ?? [])[Number(n) - 1];
      if (!target) return;
      e.preventDefault();
      if (target.id !== workspace.id && !pausedNote(target))
        switchWorkspace(routerRef.current, target.slug);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [workspace.id]);

  useEffect(() => {
    if (workspacesCache) return;
    const id = setTimeout(() => {
      apiGet<{ workspaces?: SwitcherWorkspace[] }>("/api/me")
        .then((me) => {
          workspacesCache = me.workspaces ?? [];
        })
        .catch(() => {});
    }, 2000);
    return () => clearTimeout(id);
  }, []);

  // A client navigation, so Trash and Templates open without reloading the whole app.
  const go = (sub: string) => router.push(workspacePath(workspace.slug, sub));

  return (
    <>
      <Menu
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setFilter("");
        }}
      >
        <MenuTrigger asChild>
          <button
            type="button"
            aria-label={`${workspace.name}, account and workspaces`}
            className={cn(
              "easel-hover flex min-w-0 flex-1 items-center gap-1.5 rounded-[6px] px-1 text-left text-[var(--text-primary)] hover:bg-[var(--sidebar-hover)] focus-visible:outline-offset-[-2px] data-[state=open]:bg-[var(--sidebar-active)]",
              mobile ? "h-11" : "h-9",
            )}
          >
            <WorkspaceIcon
              name={workspace.name}
              iconFileId={workspace.iconFileId}
              guildIcon={workspace.guildIcon}
              size={20}
            />
            <span className="min-w-0 truncate text-[14px] font-medium">{workspace.name}</span>
            <ChevronsUpDown size={14} className="shrink-0 text-[var(--text-tertiary)]" />
            {reviewCount > 0 ? (
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]"
                role="img"
                aria-label={`${reviewCount} workspace ${reviewCount === 1 ? "request" : "requests"} to review`}
              />
            ) : null}
            <span className="flex-1" />
            <Avatar name={user.name} src={user.avatarUrl} userId={user.id} size={20} />
          </button>
        </MenuTrigger>
        <MenuContent
          className="w-[min(300px,calc(100vw-24px))]"
          side={side}
          align="start"
          sideOffset={6}
        >
          <div className="flex items-center gap-2.5 px-1.5 pb-2 pt-1">
            <WorkspaceIcon
              name={workspace.name}
              iconFileId={workspace.iconFileId}
              guildIcon={workspace.guildIcon}
              size={32}
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14px] font-semibold leading-5">{workspace.name}</div>
              <div className="truncate text-[12px] leading-4 tabular-nums text-[var(--text-secondary)]">
                {roleLabel(user.role)}
                {members !== null ? ` · ${members} member${members === 1 ? "" : "s"}` : ""}
              </div>
            </div>
          </div>
          <MenuItem
            icon={<Settings size={15} />}
            shortcut={mobile ? undefined : "mod+,"}
            onSelect={() => openSettingsTab()}
          >
            Settings
          </MenuItem>
          {guest ? null : (
            <MenuItem icon={<UserPlus size={15} />} onSelect={() => openSettingsTab("members")}>
              Invite members
            </MenuItem>
          )}
          {guest ? null : (
            <MenuItem icon={<LayoutTemplate size={15} />} onSelect={() => go("templates")}>
              Templates
            </MenuItem>
          )}
          <MenuItem icon={<Trash2 size={15} />} onSelect={() => go("trash")}>
            Trash
          </MenuItem>
          {mobile ? null : (
            <MenuItem icon={<Keyboard size={15} />} shortcut="mod+/" onSelect={openShortcutsHelp}>
              Keyboard shortcuts
            </MenuItem>
          )}
          <ShowGettingStartedItem />
          <MenuSub>
            <MenuSubTrigger icon={preference === "light" ? <Sun size={15} /> : <Moon size={15} />}>
              <span className="flex items-center justify-between gap-2">
                Appearance
                <span className="text-[12px] font-normal text-[var(--text-tertiary)]">
                  {THEMES.find((t) => t.value === preference)?.label}
                </span>
              </span>
            </MenuSubTrigger>
            <MenuSubContent className="w-[160px]">
              <MenuRadioGroup value={preference} onValueChange={(v) => setTheme(v as Theme)}>
                {THEMES.map((t) => (
                  <MenuRadioItem key={t.value} value={t.value}>
                    {t.label}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuSubContent>
          </MenuSub>
          {status?.platformAdmin ? (
            <MenuItem icon={<ShieldCheck size={15} />} onSelect={() => router.push("/admin")}>
              <span className="flex items-center justify-between gap-2">
                Admin console
                {reviewCount > 0 ? (
                  <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--accent-bg)] px-1.5 text-[12px] font-medium tabular-nums text-[var(--accent)]">
                    {reviewCount}
                    <span className="sr-only"> to review</span>
                  </span>
                ) : null}
              </span>
            </MenuItem>
          ) : null}
          <MenuSeparator />
          <AccountHeading
            name={user.name}
            avatarUrl={user.avatarUrl}
            userId={user.id}
            label={user.email || `@${user.username}`}
            host={others.length && me ? me.host : null}
          />
          <MenuItem icon={<SmilePlus size={15} />} onSelect={openStatusDialog}>
            {myStatus && (myStatus.emoji || myStatus.text) ? (
              <StatusLine status={myStatus} />
            ) : (
              <span className="text-[var(--text-secondary)]">Set a status</span>
            )}
          </MenuItem>
          {list === null ? (
            failed ? (
              <MenuItem icon={<RefreshCw size={15} />} onSelect={retry}>
                Couldn’t load your workspaces. Try again
              </MenuItem>
            ) : (
              <div className="flex min-h-[30px] items-center gap-2 px-2" aria-hidden>
                <span className="flex w-4 shrink-0 items-center justify-center">
                  <Skeleton className="h-5 w-5 shrink-0" radius={5} />
                </span>
                <Skeleton className="h-[12px] w-[45%]" />
              </div>
            )
          ) : (
            <>
              {many ? (
                <div className="px-1 pb-1">
                  <div className="relative">
                    <Search
                      size={14}
                      aria-hidden
                      className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
                    />
                    <input
                      value={filter}
                      onChange={(e) => setFilter(e.target.value)}
                      // The menu's own typeahead would take the letters and move focus away.
                      onKeyDown={(e) => {
                        if (e.key !== "Escape" && e.key !== "ArrowDown") e.stopPropagation();
                      }}
                      placeholder={`Find among ${list.length} workspaces`}
                      aria-label="Find a workspace"
                      className="h-7 w-full rounded-[6px] bg-[var(--bg-input)] pl-7 pr-2 text-[13px] shadow-[inset_0_0_0_1px_var(--border)] outline-none placeholder:text-[var(--text-tertiary)] focus:shadow-[var(--shadow-focus)] [@media(pointer:coarse)]:text-[16px]"
                    />
                  </div>
                </div>
              ) : null}
              <div
                className={
                  many ? "easel-scroll max-h-[min(40vh,300px)] overflow-y-auto" : undefined
                }
              >
                {shown?.length === 0 ? (
                  <div className="px-2 py-1.5 text-[13px] text-[var(--text-tertiary)]">
                    No workspace matches
                  </div>
                ) : null}
                {(shown ?? []).map((w) => {
                  const current = w.id === workspace.id;
                  const note = pausedNote(w);
                  return (
                    <MenuItem
                      key={w.id}
                      disabled={!!note && !current}
                      aria-current={current ? "true" : undefined}
                      icon={
                        <WorkspaceIcon
                          name={w.name}
                          iconFileId={w.iconFileId}
                          guildIcon={w.guildIcon}
                          size={20}
                        />
                      }
                      description={note || undefined}
                      onPointerEnter={() => {
                        if (!current && !note) prefetchWorkspace(router, w.slug);
                      }}
                      onSelect={() => {
                        if (!current) switchTo(w);
                      }}
                    >
                      <WorkspaceRowLabel
                        name={w.name}
                        current={current}
                        shortcut={shortcutFor(accounts?.activeAccountId ?? null, w.slug)}
                      />
                    </MenuItem>
                  );
                })}
              </div>
            </>
          )}
          {pendingRequests.map((r) => (
            <MenuItem
              key={r.id}
              onSelect={() => setDetails(r)}
              description="Waiting for approval"
              icon={
                <span
                  aria-hidden
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] border border-dashed border-[var(--border-strong)] text-[var(--text-tertiary)]"
                >
                  <Clock size={12} />
                </span>
              }
            >
              {r.name}
            </MenuItem>
          ))}
          <MenuItem icon={<Plus size={15} />} onSelect={openRequestWorkspace}>
            <span className="text-[var(--text-secondary)]">Request a workspace</span>
          </MenuItem>
          {app
            ? others.map((a) => (
                <OtherAccount
                  key={a.id}
                  account={a}
                  mobile={mobile}
                  shortcutFor={(slug) => shortcutFor(a.id, slug)}
                />
              ))
            : null}
          <MenuSeparator />
          {app ? (
            <MenuItem icon={<UserPlus size={15} />} onSelect={() => app.addAccount()}>
              Add another account
            </MenuItem>
          ) : null}
          <MenuItem icon={<LogOut size={15} />} onSelect={() => void logOut()}>
            {others.length ? "Log out of this account" : "Log out"}
          </MenuItem>
          {app && !guest ? (
            <>
              <MenuSeparator />
              <MenuItem
                icon={<Sparkles size={15} style={{ color: "#8b5cf6" }} />}
                onSelect={() => setConnectOpen(true)}
              >
                <span className="flex flex-col leading-4">
                  <span>Connect your agent</span>
                  <span className="text-[11px] font-normal text-[var(--text-tertiary)]">
                    Claude, Codex, Cursor and more
                  </span>
                </span>
              </MenuItem>
            </>
          ) : null}
        </MenuContent>
      </Menu>
      {app && connectMounted ? (
        <ConnectAgentDialog open={connectOpen} onOpenChange={setConnectOpen} />
      ) : null}
      <RequestWorkspaceHost />
      {detailsMounted ? (
        <RequestDetailsDialog request={details} onOpenChange={(o) => !o && setDetails(null)} />
      ) : null}
    </>
  );
}

/** A workspace row's words: its name, then a tick for the one you're in or its shortcut. */
function WorkspaceRowLabel({
  name,
  current,
  shortcut,
}: {
  name: string;
  current: boolean;
  shortcut: string | null;
}) {
  return (
    <span className="flex items-center gap-2">
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {current ? (
        <Check size={14} className="shrink-0 text-[var(--text-secondary)]" />
      ) : shortcut ? (
        <span
          suppressHydrationWarning
          className="shrink-0 text-[12px] tabular-nums text-[var(--text-tertiary)]"
        >
          {formatCombo(shortcut)}
        </span>
      ) : null}
    </span>
  );
}

/** Whose workspaces follow: their picture, their address, and the server when it matters. */
function AccountHeading({
  name,
  avatarUrl,
  userId,
  label,
  host,
  badge,
}: {
  name: string;
  avatarUrl: string | null;
  userId?: string;
  label: string;
  host?: string | null;
  badge?: ReactNode;
}) {
  return (
    <div className="flex min-h-[30px] items-center gap-2 px-2">
      {/* A 20px picture centred in the items' 16px icon column, so the words line up. */}
      <span className="flex w-4 shrink-0 items-center justify-center">
        <Avatar name={name} src={avatarUrl} userId={userId} size={20} />
      </span>
      <div className="min-w-0 flex-1 truncate text-[12px] font-medium text-[var(--text-tertiary)]">
        {label}
        {host ? <span className="font-normal"> · {host}</span> : null}
      </div>
      {badge}
    </div>
  );
}

/**
 * Another account signed in to Easel Desktop, as Notion lists them: its address, then its
 * workspaces, each a click from being on screen. Its pages are kept loaded in the background,
 * so the switch shows them at once. One whose session ended offers to sign in again; an app too
 * old to list workspaces offers the account itself.
 */
function OtherAccount({
  account: a,
  mobile,
  shortcutFor,
}: {
  account: DesktopAccount;
  mobile: boolean;
  shortcutFor: (slug: string | null) => string | null;
}) {
  const app = desktop()?.settings;
  if (!app) return null;
  const host = (() => {
    try {
      return new URL(window.location.href).host === a.host ? null : a.host;
    } catch {
      return a.host;
    }
  })();
  const unread = a.unread ? (
    <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--accent-bg)] px-1.5 text-[12px] font-medium tabular-nums text-[var(--accent)]">
      {a.unread > 99 ? "99+" : a.unread}
      <span className="sr-only"> unread</span>
    </span>
  ) : null;
  const open = (slug: string) =>
    app.openAccount ? app.openAccount(a.id, workspacePath(slug)) : app.switchAccount(a.id);
  return (
    <>
      <MenuSeparator />
      <AccountHeading
        name={a.name}
        avatarUrl={a.avatarUrl}
        userId={a.id}
        label={a.email || a.name}
        host={host}
        badge={unread}
      />
      {a.expired ? (
        <MenuItem
          icon={<RefreshCw size={15} />}
          description="Signed out on this computer"
          onSelect={() => app.switchAccount(a.id)}
        >
          Sign in again
        </MenuItem>
      ) : a.workspaces?.length ? (
        a.workspaces.map((w) => (
          <MenuItem
            key={w.slug}
            icon={<WorkspacePicture name={w.name} src={w.icon} />}
            onSelect={() => open(w.slug)}
          >
            <WorkspaceRowLabel
              name={w.name}
              current={false}
              shortcut={mobile ? null : shortcutFor(w.slug)}
            />
          </MenuItem>
        ))
      ) : (
        <MenuItem icon={<ArrowLeftRight size={15} />} onSelect={() => app.switchAccount(a.id)}>
          <WorkspaceRowLabel
            name={a.workspaces ? "Open this account" : "Switch to this account"}
            current={false}
            shortcut={mobile ? null : shortcutFor(null)}
          />
        </MenuItem>
      )}
    </>
  );
}

/**
 * Another account's workspace picture: the app hands it over ready to draw (that account's
 * files aren't this page's to fetch), or there's none and the initial stands in.
 */
function WorkspacePicture({ name, src }: { name: string; src: string | null }) {
  const [broken, setBroken] = useState(false);
  if (src && !broken)
    return (
      <img
        src={src}
        alt=""
        onError={() => setBroken(true)}
        style={{ width: 20, height: 20, borderRadius: 5 }}
        className="shrink-0 object-cover"
      />
    );
  return <WorkspaceIcon name={name} iconFileId={null} size={20} />;
}

const seenNotices = new Set<string>();
let noticesPrimed = false;

/**
 * Keeps the Inbox badge honest about platform notifications (a request to review, an answer to
 * yours), and says so with a toast when one arrives while the app is open.
 */
function useTenancySignals(
  status: ReturnType<typeof useTenancyStatus>,
  openDetails: (request: MyRequest) => void,
) {
  const { unreadCount, setUnreadCount } = useWorkspace();
  const { toast } = useToast();
  const router = useRouter();
  const lastUnread = useRef<number | null>(null);
  useEffect(() => {
    if (!status) return;
    if (status.unread !== null && status.unread !== lastUnread.current) {
      if (lastUnread.current !== null || status.unread !== unreadCount)
        setUnreadCount(status.unread);
      lastUnread.current = status.unread;
    }
    const fresh: PlatformNotice[] = [];
    for (const n of status.notifications) {
      if (seenNotices.has(n.id)) continue;
      seenNotices.add(n.id);
      if (noticesPrimed) fresh.push(n);
    }
    noticesPrimed = true;
    if (fresh.some((n) => n.kind === "workspace_approved")) workspacesCache = null;
    for (const n of fresh.slice(0, 3)) {
      const payload = parsePayload(n.payload_json);
      const name = String(payload.name ?? "your workspace");
      if (n.kind === "workspace_approved") {
        const slug = n.approved_workspace?.slug ?? String(payload.slug ?? "");
        toast(`Your workspace ${name} is ready`, {
          tone: "success",
          duration: 10_000,
          action: { label: "Open", onClick: () => switchWorkspace(router, slug) },
        });
      } else if (n.kind === "workspace_declined") {
        const request = status.requests.find((r) => r.id === payload.requestId);
        toast(`Your request for ${name} was declined`, {
          duration: 10_000,
          action: request ? { label: "Details", onClick: () => openDetails(request) } : undefined,
        });
      } else if (n.kind === "workspace_request") {
        toast(`New workspace request: ${name}`, {
          duration: 8_000,
          action: { label: "Review", onClick: () => router.push("/admin/requests") },
        });
      }
    }
  }, [status]);
}

/** Right-click menu for the workspace button: the same destinations as its dropdown. */
export function WorkspaceContextMenu({ children }: { children: ReactElement }) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        <WorkspaceMenuBody />
      </ContextMenuContent>
    </ContextMenu>
  );
}

function WorkspaceMenuBody() {
  const { user, workspace } = useWorkspace();
  const links = useLinkActions();
  const router = useRouter();
  const { list, failed, retry } = useWorkspaceList(true);

  const others = (list ?? []).filter((w) => w.id !== workspace.id);
  const entries: MenuInput[] = [
    {
      type: "item",
      label: "Settings",
      icon: <Settings size={15} />,
      shortcut: "mod+,",
      onSelect: () => openSettingsTab(),
    },
    user.role !== "guest" && {
      type: "item",
      label: "People",
      icon: <Users size={15} />,
      onSelect: () => openSettingsTab("members"),
    },
    {
      type: "item",
      label: "Copy workspace link",
      icon: <Link2 size={15} />,
      onSelect: () => void links.copyLink(workspacePath(workspace.slug)),
    },
    { type: "separator" },
    {
      type: "sub",
      label: "Switch workspace",
      icon: <ArrowLeftRight size={15} />,
      entries: [
        ...others.map(
          (w): MenuInput => ({
            type: "item",
            label: w.name,
            icon: (
              <WorkspaceIcon
                name={w.name}
                iconFileId={w.iconFileId}
                guildIcon={w.guildIcon}
                size={16}
              />
            ),
            disabled: !!pausedNote(w),
            onSelect: () => switchWorkspace(router, w.slug),
          }),
        ),
        !others.length &&
          (failed
            ? {
                type: "item",
                label: "Couldn’t load workspaces. Try again",
                icon: <RefreshCw size={15} />,
                onSelect: retry,
              }
            : {
                type: "item",
                label: list ? "No other workspaces" : "Loading…",
                disabled: true,
                onSelect: () => {},
              }),
        { type: "separator" },
        {
          type: "item",
          label: "Request a workspace",
          icon: <Plus size={15} />,
          onSelect: openRequestWorkspace,
        },
      ],
    },
    { type: "separator" },
    { type: "item", label: "Log out", icon: <LogOut size={15} />, onSelect: () => void logOut() },
  ];
  return <ContextMenuEntries entries={entries} />;
}
