"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { pausedNote } from "@/lib/membership-labels";
import type { MenuInput } from "@/lib/menu-entries";
import { relativeTime } from "@/lib/time";
import { Avatar } from "@/ui/avatar";
import { Button, iconButtonClass } from "@/ui/button";
import { AtSign, MoreHorizontal, RefreshCw, RotateCcw, Search, UserMinus } from "@/ui/icons";
import { Select } from "@/ui/inputs";
import { Menu, MenuContent, MenuTrigger } from "@/ui/menu";
import { EntriesContextMenu, MenuEntries } from "@/ui/menu-entries";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import { useWorkspace } from "../providers";
import { InviteLinks } from "./invite-links";
import { SettingsEmpty, SettingsSection, SettingsTable } from "./primitives";

type Member = {
  id: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  email: string | null;
  role: string;
  disabled: boolean;
  lastSeenAt: string | null;
  roleSource?: string | null;
  status?: string;
  statusReason?: string | null;
  guest?: boolean;
};

export type SeatUsage = { members: number; guests: number; maxMembers: number; maxGuests: number };

const SOURCE_LABELS: Record<string, string> = {
  guild_owner: "Server owner",
  guild_permission: "Manage Server",
  mapping: "Role mapping",
  manual: "Set manually",
  default: "Server member",
  legacy: "Existing member",
  invite: "Invited",
};

const ALL_ROLES = [
  { value: "owner", label: "Workspace owner" },
  { value: "admin", label: "Admin" },
  { value: "member", label: "Member" },
  { value: "guest", label: "Guest" },
];

export function SeatMeter({ label, used, max }: { label: string; used: number; max: number }) {
  const pct = max > 0 ? Math.min(100, Math.round((used / max) * 100)) : 0;
  return (
    <div className="min-w-0 flex-1" data-settings-row>
      <div className="flex items-baseline justify-between text-[13px]">
        <span>{label}</span>
        <span className="tabular-nums text-[var(--text-secondary)]">
          {used} of {max}
        </span>
      </div>
      <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-[var(--bg-active)]">
        <div
          className={`h-full rounded-full ${pct >= 90 ? "bg-[var(--danger)]" : "bg-[var(--accent)]"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

const toMember = (m: any): Member => ({
  id: m.id,
  name: m.name,
  username: m.username,
  avatarUrl: m.avatarUrl ?? null,
  email: null,
  role: m.role,
  disabled: m.status !== "active",
  lastSeenAt: m.lastSeenAt ?? null,
  roleSource: m.roleSource ?? null,
  status: m.status,
  statusReason: m.statusReason ?? null,
  guest: !!m.guest,
});

export function MembersSettings({
  members,
  canManage,
  isOwner,
  seats: initialSeats,
  discordLinked = true,
}: {
  members: Member[];
  mappings?: any[];
  guildRoles?: { id: string; name: string }[];
  canManage: boolean;
  isOwner: boolean;
  seats?: SeatUsage | null;
  discordLinked?: boolean;
}) {
  const { toast } = useToast();
  const { user: me } = useWorkspace();
  const [list, setList] = useState(members);
  const [seats, setSeats] = useState<SeatUsage | null>(initialSeats ?? null);
  const [syncing, setSyncing] = useState(false);
  const [filter, setFilter] = useState<"active" | "paused">("active");
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!canManage || initialSeats) return;
    apiGet<{ users: any[]; seats?: SeatUsage }>("/api/members?all=1")
      .then((r) => {
        setList(r.users.map(toMember));
        setSeats(r.seats ?? null);
      })
      .catch(() => {});
  }, [canManage, initialSeats]);

  const people = list.filter((m) => m.role !== "guest" && !m.guest);
  const active = people.filter((m) => !m.disabled);
  const paused = people.filter((m) => m.disabled);
  const q = query.trim().toLowerCase();
  const shown = (canManage && filter === "paused" ? paused : active).filter(
    (m) => !q || m.name.toLowerCase().includes(q) || m.username.toLowerCase().includes(q),
  );

  const change = async (m: Member, body: Record<string, unknown>, apply: Partial<Member>) => {
    try {
      await apiPatch(`/api/members/${m.id}`, body);
      setList((prev) => prev.map((x) => (x.id === m.id ? { ...x, ...apply } : x)));
      return true;
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not update that person", {
        tone: "error",
      });
      return false;
    }
  };

  const setRole = async (m: Member, role: string) => {
    if (await change(m, { role }, { role, roleSource: "manual" }))
      toast(`${m.name} is now ${ALL_ROLES.find((r) => r.value === role)?.label.toLowerCase()}`);
  };

  const setDisabled = (m: Member) =>
    change(
      m,
      { disabled: !m.disabled },
      m.disabled
        ? { disabled: false, status: "active", statusReason: null }
        : { disabled: true, status: "removed", statusReason: "removed_by_admin" },
    );

  const memberEntries = (m: Member, lockedOwner: boolean, self: boolean): MenuInput[] => [
    {
      type: "item",
      label: "Copy username",
      icon: <AtSign size={15} />,
      onSelect: () => void navigator.clipboard.writeText(`@${m.username}`).catch(() => {}),
    },
    canManage && !lockedOwner && !self && { type: "separator" },
    canManage &&
      !lockedOwner &&
      !self && {
        type: "item",
        label: m.disabled ? "Restore member" : "Remove from workspace",
        icon: m.disabled ? <RotateCcw size={15} /> : <UserMinus size={15} />,
        danger: !m.disabled,
        onSelect: () => void setDisabled(m),
      },
  ];

  return (
    <>
      {canManage && seats ? (
        <SettingsSection
          title="Seats"
          description="Seat limits are set by the Easel platform admins."
        >
          <div className="flex flex-col gap-4 py-3 sm:flex-row sm:gap-8">
            <SeatMeter label="Members" used={seats.members} max={seats.maxMembers} />
            <SeatMeter label="Guests" used={seats.guests} max={seats.maxGuests} />
          </div>
        </SettingsSection>
      ) : null}

      {canManage ? <InviteLinks discordLinked={discordLinked} /> : null}

      <SettingsSection
        title="Members"
        actions={
          canManage && discordLinked ? (
            <Button
              size="sm"
              variant="subtle"
              loading={syncing}
              onClick={async () => {
                setSyncing(true);
                try {
                  const res = await apiPost<{ synced: number; removed: number }>(
                    "/api/members/resync-roles",
                  );
                  toast(`Synced ${res.synced} members, paused ${res.removed}`);
                } catch {
                  toast("Could not reach Discord", { tone: "error" });
                } finally {
                  setSyncing(false);
                }
              }}
            >
              {syncing ? null : <RefreshCw size={14} />}
              Resync Discord roles
            </Button>
          ) : null
        }
      >
        <div className="flex flex-wrap items-center gap-2 pb-2 pt-1">
          {canManage ? (
            <div className="flex items-center gap-0.5" role="tablist" aria-label="Member status">
              {(
                [
                  ["active", "Active", active.length],
                  ["paused", "Paused", paused.length],
                ] as const
              ).map(([id, label, count]) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={filter === id}
                  key={id}
                  onClick={() => setFilter(id)}
                  className={cn(
                    "easel-hover h-7 rounded-[8px] px-2 text-[14px]",
                    filter === id
                      ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
                  )}
                >
                  {label} <span className="text-[var(--text-tertiary)]">{count}</span>
                </button>
              ))}
            </div>
          ) : null}
          <label className="ml-auto flex h-7 w-full items-center gap-1.5 rounded-[8px] px-2 text-[14px] shadow-[inset_0_0_0_1px_var(--border-strong)] focus-within:shadow-[var(--shadow-focus)] sm:w-[200px]">
            <Search size={14} className="shrink-0 text-[var(--text-tertiary)]" />
            <input
              data-bare
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search people"
              aria-label="Search people"
              className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-[var(--text-tertiary)]"
            />
          </label>
        </div>

        <SettingsTable>
          <div data-head className="gap-3">
            <span className="min-w-0 flex-1">User</span>
            <span className="hidden w-[110px] sm:block">
              {canManage && filter === "paused" ? "Reason" : "Last active"}
            </span>
            <span className="w-[112px] sm:w-[150px]">Role</span>
            <span className="w-7" />
          </div>
          {shown.map((m) => {
            const lockedOwner = m.role === "owner" && !isOwner;
            const self = m.id === me.id;
            const entries = memberEntries(m, lockedOwner, self);
            return (
              <EntriesContextMenu key={m.id} entries={entries}>
                <div data-tr className="group gap-3">
                  <span className="flex min-w-0 flex-1 items-center gap-2.5">
                    <Avatar name={m.name} src={m.avatarUrl} userId={m.id} size={28} />
                    <span className="min-w-0">
                      <span
                        className={cn("block truncate text-[14px]", m.disabled && "opacity-60")}
                      >
                        {m.name}
                        {self ? (
                          <span className="ml-1.5 text-[12px] text-[var(--text-tertiary)]">
                            You
                          </span>
                        ) : null}
                      </span>
                      <span className="block truncate text-[12px] text-[var(--text-secondary)]">
                        @{m.username}
                        {canManage && m.roleSource
                          ? ` · ${SOURCE_LABELS[m.roleSource] ?? m.roleSource}`
                          : ""}
                      </span>
                    </span>
                  </span>
                  <span className="hidden w-[110px] truncate text-[13px] text-[var(--text-secondary)] sm:block">
                    {canManage && filter === "paused"
                      ? (pausedNote({
                          status: "active",
                          membershipStatus: m.status ?? "removed",
                          membershipReason: m.statusReason ?? null,
                        }) ?? "Paused")
                      : m.lastSeenAt
                        ? relativeTime(m.lastSeenAt)
                        : "Never"}
                  </span>
                  <span className="w-[112px] sm:w-[150px]">
                    {canManage && !lockedOwner && !m.disabled ? (
                      <Select
                        className="-ml-2"
                        value={m.role}
                        onValueChange={(role) => void setRole(m, role)}
                        options={ALL_ROLES.filter((o) => (o.value === "owner" ? isOwner : true))}
                      />
                    ) : (
                      <span className="text-[14px] text-[var(--text-secondary)]">
                        {ALL_ROLES.find((r) => r.value === m.role)?.label ?? m.role}
                      </span>
                    )}
                  </span>
                  <span className="w-7">
                    <Menu>
                      <MenuTrigger asChild>
                        <button
                          type="button"
                          aria-label={`Actions for ${m.name}`}
                          className={iconButtonClass}
                        >
                          <MoreHorizontal size={16} />
                        </button>
                      </MenuTrigger>
                      <MenuContent align="end">
                        <MenuEntries entries={entries} />
                      </MenuContent>
                    </Menu>
                  </span>
                </div>
              </EntriesContextMenu>
            );
          })}
        </SettingsTable>
        {!shown.length ? (
          <SettingsEmpty>
            {q
              ? `No one matches "${query.trim()}".`
              : filter === "paused" && canManage
                ? "Nobody is paused."
                : "No members to show."}
          </SettingsEmpty>
        ) : null}
      </SettingsSection>
    </>
  );
}
