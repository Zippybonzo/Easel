"use client";

import { clearOfflineDocs } from "@/editor/collab/offline-store";
import { cn } from "@/lib/cn";
import { apiGet, apiPost } from "@/lib/fetcher";
import { formatCombo, isMac } from "@/lib/keyboard";
import { type SwitcherWorkspace, pausedNote, roleLabel } from "@/lib/membership-labels";
import type { MenuInput } from "@/lib/menu-entries";
import { workspacePath } from "@/lib/paths";
import {
  ArrowLeftRight,
  Check,
  ChevronsUpDown,
  Keyboard,
  LayoutTemplate,
  Link2,
  LogOut,
  Moon,
  Plus,
  RefreshCw,
  Settings,
  Sun,
  Trash2,
  UserPlus,
  Users,
} from "@/ui/icons";
import { useRouter } from "next/navigation";
import { type ReactElement, useEffect, useState } from "react";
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
import { Skeleton } from "../skeleton";
import { useLinkActions } from "./page-actions";
import { type Theme, useTheme, useWorkspace } from "./providers";
import { openShortcutsHelp } from "./shortcuts-help";

const openSettingsTab = (tab = "") =>
  window.dispatchEvent(new CustomEvent("easel:open-settings", { detail: tab }));

async function logOut() {
  try {
    await apiPost("/api/auth/logout");
  } catch {
  } finally {
    await clearOfflineDocs().catch(() => {});
    window.location.assign("/login");
  }
}

export function WorkspaceIcon({
  name,
  iconFileId,
  guildIcon,
  size = 22,
}: {
  name: string;
  iconFileId: string | null;
  guildIcon?: string | null;
  size?: number;
}) {
  const src = iconFileId ? `/api/files/${iconFileId}?v=thumb` : (guildIcon ?? null);
  // A quarter of the side, like teamspace tiles, so a 16px icon is not a circle and a 34px one is not boxy.
  const borderRadius = Math.max(4, Math.round(size * 0.25));
  if (src) {
    return (
      <img
        src={src}
        alt=""
        style={{ width: size, height: size, borderRadius }}
        className="shrink-0 object-cover"
      />
    );
  }
  return (
    <span
      aria-hidden
      style={{ width: size, height: size, fontSize: Math.round(size * 0.55), borderRadius }}
      className="flex shrink-0 items-center justify-center bg-[var(--accent-fill)] font-semibold leading-none text-white"
    >
      {(name.trim().slice(0, 1) || "?").toUpperCase()}
    </span>
  );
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

const switchTo = (w: SwitcherWorkspace) => window.location.assign(workspacePath(w.slug));

/**
 * The compact account row at the foot of the sidebar: workspace and avatar on one line, opening
 * a Notion-style popover with the workspace, quick actions, every workspace and the account.
 */
export function AccountMenu({ mobile = false }: { mobile?: boolean }) {
  const { user, workspace } = useWorkspace();
  const { preference, setTheme } = useTheme();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { list, failed, retry } = useWorkspaceList(open);
  const members = useMemberCount(open, workspace.id);
  const guest = user.role === "guest";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const modDown = isMac ? e.metaKey : e.ctrlKey;
      if (!modDown || !e.altKey || e.shiftKey) return;
      const n = /^Digit([1-9])$/.exec(e.code)?.[1];
      if (!n) return;
      const target = (workspacesCache ?? [])[Number(n) - 1];
      if (!target) return;
      e.preventDefault();
      if (target.id !== workspace.id && !pausedNote(target)) switchTo(target);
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
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger asChild>
        <button
          type="button"
          aria-label={`${workspace.name}, account and workspaces`}
          className={cn(
            "easel-hover flex min-w-0 flex-1 items-center gap-2 rounded-[8px] px-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--sidebar-hover)] focus-visible:outline-offset-[-2px] data-[state=open]:bg-[var(--sidebar-active)]",
            mobile ? "h-11" : "h-9",
          )}
        >
          <WorkspaceIcon
            name={workspace.name}
            iconFileId={workspace.iconFileId}
            guildIcon={workspace.guildIcon}
            size={22}
          />
          <span className="min-w-0 truncate text-[14px] font-medium">{workspace.name}</span>
          <ChevronsUpDown size={14} className="shrink-0 text-[var(--text-tertiary)]" />
          <span className="flex-1" />
          <Avatar name={user.name} src={user.avatarUrl} userId={user.id} size={22} />
        </button>
      </MenuTrigger>
      <MenuContent
        className="w-[min(300px,calc(100vw-24px))]"
        side="top"
        align="start"
        sideOffset={6}
      >
        <div className="flex items-center gap-2.5 px-2 pb-2 pt-1.5">
          <WorkspaceIcon
            name={workspace.name}
            iconFileId={workspace.iconFileId}
            guildIcon={workspace.guildIcon}
            size={34}
          />
          <div className="min-w-0">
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
        <MenuSeparator />
        <div className="flex min-h-[30px] items-center gap-2 px-2">
          <Avatar name={user.name} src={user.avatarUrl} userId={user.id} size={20} />
          <div className="min-w-0 flex-1 truncate text-[12px] font-medium text-[var(--text-tertiary)]">
            {user.email || `@${user.username}`}
          </div>
        </div>
        {list === null ? (
          failed ? (
            <MenuItem icon={<RefreshCw size={15} />} onSelect={retry}>
              Couldn't load your workspaces. Try again
            </MenuItem>
          ) : (
            <div className="flex min-h-[30px] items-center gap-2 px-2" aria-hidden>
              <Skeleton className="h-5 w-5 shrink-0" radius={5} />
              <Skeleton className="h-[12px] w-[45%]" />
            </div>
          )
        ) : (
          list.map((w, i) => {
            const current = w.id === workspace.id;
            const note = pausedNote(w);
            return (
              <MenuItem
                key={w.id}
                disabled={!!note && !current}
                aria-current={current ? "true" : undefined}
                onSelect={() => {
                  if (!current) switchTo(w);
                }}
              >
                <span className="flex items-center gap-2">
                  <WorkspaceIcon
                    name={w.name}
                    iconFileId={w.iconFileId}
                    guildIcon={w.guildIcon}
                    size={20}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px]">{w.name}</span>
                    {note ? (
                      <span className="block truncate text-[12px] text-[var(--text-tertiary)]">
                        {note}
                      </span>
                    ) : null}
                  </span>
                  {current ? (
                    <Check size={14} className="shrink-0 text-[var(--text-secondary)]" />
                  ) : i < 9 && !mobile ? (
                    <span
                      suppressHydrationWarning
                      className="shrink-0 text-[12px] tabular-nums text-[var(--text-tertiary)]"
                    >
                      {formatCombo(switchCombo(i + 1))}
                    </span>
                  ) : null}
                </span>
              </MenuItem>
            );
          })
        )}
        <MenuItem icon={<Plus size={15} />} onSelect={() => window.location.assign("/welcome")}>
          <span className="text-[var(--text-secondary)]">Join or create a workspace</span>
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={<LogOut size={15} />} onSelect={() => void logOut()}>
          Log out
        </MenuItem>
      </MenuContent>
    </Menu>
  );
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
            onSelect: () => window.location.assign(workspacePath(w.slug)),
          }),
        ),
        !others.length &&
          (failed
            ? {
                type: "item",
                label: "Couldn't load workspaces. Try again",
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
          label: "Join or create a workspace",
          icon: <Plus size={15} />,
          onSelect: () => window.location.assign("/welcome"),
        },
      ],
    },
    { type: "separator" },
    { type: "item", label: "Log out", icon: <LogOut size={15} />, onSelect: () => void logOut() },
  ];
  return <ContextMenuEntries entries={entries} />;
}
