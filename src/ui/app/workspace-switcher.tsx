"use client";

import { clearOfflineDocs } from "@/editor/collab/offline-store";
import { apiGet, apiPost } from "@/lib/fetcher";
import { type SwitcherWorkspace, pausedNote, roleLabel } from "@/lib/membership-labels";
import type { MenuInput } from "@/lib/menu-entries";
import { workspacePath } from "@/lib/paths";
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  Link2,
  LogOut,
  Plus,
  Settings,
  Users,
} from "@/ui/icons";
import { type ReactElement, useEffect, useState } from "react";
import { Avatar } from "../avatar";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "../context-menu";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "../menu";
import { ContextMenuEntries } from "../menu-entries";
import { useLinkActions } from "./page-actions";
import { useWorkspace } from "./providers";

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
  if (src) {
    return (
      <img
        src={src}
        alt=""
        style={{ width: size, height: size }}
        className="shrink-0 rounded-[8px] object-cover"
      />
    );
  }
  return (
    <span
      style={{ width: size, height: size, fontSize: Math.round(size * 0.55) }}
      className="flex shrink-0 items-center justify-center rounded-[8px] bg-[var(--accent)] font-bold leading-none text-white"
    >
      {(name.trim().slice(0, 1) || "?").toUpperCase()}
    </span>
  );
}

export function WorkspaceSwitcher({ placement = "bottom" }: { placement?: "top" | "bottom" }) {
  const { user, workspace } = useWorkspace();
  const [list, setList] = useState<SwitcherWorkspace[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = () => {
    setFailed(false);
    apiGet<{ workspaces?: SwitcherWorkspace[] }>("/api/me")
      .then((me) => setList(me.workspaces ?? []))
      .catch(() => setFailed(true));
  };

  const openSettings = () => openSettingsTab();
  const logout = logOut;

  return (
    <Menu onOpenChange={(open) => open && load()}>
      <MenuTrigger asChild>
        <button
          type="button"
          aria-label="Switch workspace"
          className="easel-hover flex h-[30px] min-w-0 items-center gap-2 rounded-[8px] px-1.5 text-[var(--text-primary)] hover:bg-[var(--sidebar-hover)] data-[state=open]:bg-[var(--sidebar-active)]"
        >
          <WorkspaceIcon
            name={workspace.name}
            iconFileId={workspace.iconFileId}
            guildIcon={workspace.guildIcon}
            size={20}
          />
          <span className="min-w-0 truncate text-[14px] font-medium">{workspace.name}</span>
          <ChevronDown size={13} className="shrink-0 text-[var(--text-tertiary)]" />
        </button>
      </MenuTrigger>
      <MenuContent className="w-[280px]" side={placement} align="start">
        <div className="flex items-center gap-2 px-2 py-1.5">
          <Avatar name={user.name} src={user.avatarUrl} userId={user.id} size={28} />
          <div className="min-w-0">
            <div className="truncate text-[14px] font-medium">{user.name}</div>
            <div className="truncate text-[12px] text-[var(--text-secondary)]">
              @{user.username}
            </div>
          </div>
        </div>
        <MenuSeparator />
        {list === null ? (
          <div className="px-2 py-1.5 text-[13px] text-[var(--text-tertiary)]">
            {failed ? "Could not load workspaces" : "Loading…"}
          </div>
        ) : (
          list.map((w) => {
            const current = w.id === workspace.id;
            const note = pausedNote(w);
            return (
              <MenuItem
                key={w.id}
                disabled={!!note && !current}
                onSelect={() => {
                  if (!current) window.location.assign(workspacePath(w.slug));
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
                    <span className="block truncate text-[12px] text-[var(--text-tertiary)]">
                      {note ?? roleLabel(w.role)}
                    </span>
                  </span>
                  {current ? (
                    <Check size={14} className="shrink-0 text-[var(--text-secondary)]" />
                  ) : null}
                </span>
              </MenuItem>
            );
          })
        )}
        <MenuItem icon={<Plus size={15} />} onSelect={() => window.location.assign("/welcome")}>
          Join or create a workspace
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={<Settings size={15} />} onSelect={openSettings}>
          Settings
        </MenuItem>
        <MenuItem icon={<LogOut size={15} />} onSelect={logout}>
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
  const [list, setList] = useState<SwitcherWorkspace[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    apiGet<{ workspaces?: SwitcherWorkspace[] }>("/api/me")
      .then((me) => live && setList(me.workspaces ?? []))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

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
        !others.length && {
          type: "item",
          label: failed ? "Could not load workspaces" : list ? "No other workspaces" : "Loading…",
          disabled: true,
          onSelect: () => {},
        },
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
