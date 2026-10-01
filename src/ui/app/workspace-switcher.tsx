"use client";

import { clearOfflineDocs } from "@/editor/collab/offline-store";
import { apiGet, apiPost } from "@/lib/fetcher";
import { type SwitcherWorkspace, pausedNote, roleLabel } from "@/lib/membership-labels";
import { workspacePath } from "@/lib/paths";
import { Check, ChevronDown, LogOut, Plus, Settings } from "lucide-react";
import { useState } from "react";
import { Avatar } from "../avatar";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "../menu";
import { useWorkspace } from "./providers";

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

  const openSettings = () =>
    window.dispatchEvent(new CustomEvent("easel:open-settings", { detail: "" }));

  const logout = async () => {
    try {
      await apiPost("/api/auth/logout");
    } catch {
    } finally {
      await clearOfflineDocs().catch(() => {});
      window.location.assign("/login");
    }
  };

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
