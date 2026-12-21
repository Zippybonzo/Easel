"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { pausedNote } from "@/lib/membership-labels";
import type { MenuInput } from "@/lib/menu-entries";
import { relativeTime } from "@/lib/time";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { AtSign, MoreHorizontal, RefreshCw, RotateCcw, Search, UserMinus, Users } from "@/ui/icons";
import { Select } from "@/ui/inputs";
import { Menu, MenuContent, MenuTrigger } from "@/ui/menu";
import { EntriesContextMenu, MenuEntries } from "@/ui/menu-entries";
import { PanelError } from "@/ui/panel-error";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import { useWorkspace } from "../providers";
import { InviteLinks } from "./invite-links";
import {
  SettingsEmpty,
  SettingsSearch,
  SettingsSection,
  SettingsTable,
  SettingsTabs,
  rowActionClass,
} from "./primitives";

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
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[14px] font-medium">{label}</span>
        <span className="text-[12px] tabular-nums text-[var(--text-secondary)]">
          {used.toLocaleString()} of {max.toLocaleString()}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={`${label} seats used`}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={Math.min(used, max)}
        className="mt-2 h-1 overflow-hidden rounded-full bg-[var(--bg-active)]"
      >
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-200",
            pct >= 90 ? "bg-[var(--danger)]" : "bg-[var(--accent)]",
          )}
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
  const confirm = useConfirm();
  const { user: me } = useWorkspace();
  const [list, setList] = useState(members);
  const [seats, setSeats] = useState<SeatUsage | null>(initialSeats ?? null);
  const [syncing, setSyncing] = useState(false);
  const [filter, setFilter] = useState<"active" | "paused">("active");
  const [query, setQuery] = useState("");
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // The list already shown stays up when the refresh fails; the error sits above it with a retry.
  useEffect(() => {
    if (!canManage || initialSeats) return;
    setLoadError(false);
    apiGet<{ users: any[]; seats?: SeatUsage }>("/api/members?all=1")
      .then((r) => {
        setList(r.users.map(toMember));
        setSeats(r.seats ?? null);
      })
      .catch(() => setLoadError(true));
  }, [canManage, initialSeats, attempt]);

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
    if (!(await change(m, { role }, { role, roleSource: "manual" }))) return;
    const label = ALL_ROLES.find((r) => r.value === role)?.label.toLowerCase() ?? role;
    toast(`${m.name} is now ${/^[aeiou]/.test(label) ? "an" : "a"} ${label}`);
  };

  const setDisabled = async (m: Member) => {
    if (
      !m.disabled &&
      !(await confirm({
        title: `Remove “${m.name}” from the workspace?`,
        description: "They lose access right away. You can let them back in from the Paused list.",
        confirmLabel: "Remove member",
      }))
    )
      return;
    const done = await change(
      m,
      { disabled: !m.disabled },
      m.disabled
        ? { disabled: false, status: "active", statusReason: null }
        : { disabled: true, status: "removed", statusReason: "removed_by_admin" },
    );
    if (done) toast(m.disabled ? `${m.name} was restored` : `${m.name} was removed`);
  };

  const copyUsername = (m: Member) =>
    navigator.clipboard
      .writeText(`@${m.username}`)
      .then(() => toast("Username copied"))
      .catch(() => toast("Could not copy the username", { tone: "error" }));

  const memberEntries = (m: Member, lockedOwner: boolean, self: boolean): MenuInput[] => [
    {
      type: "item",
      label: "Copy username",
      icon: <AtSign size={15} />,
      onSelect: () => void copyUsername(m),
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
          <div className="flex flex-col gap-4 py-3 sm:flex-row sm:gap-10">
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
              variant="outline"
              loading={syncing}
              onClick={async () => {
                setSyncing(true);
                try {
                  const res = await apiPost<{ synced: number; removed: number }>(
                    "/api/members/resync-roles",
                  );
                  toast(
                    `Synced ${res.synced} ${res.synced === 1 ? "member" : "members"}, paused ${res.removed}`,
                  );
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
        <div className="flex flex-wrap items-center gap-2 py-2">
          {canManage ? (
            <SettingsTabs
              label="Member status"
              value={filter}
              onChange={setFilter}
              tabs={[
                { value: "active", label: "Active", count: active.length },
                { value: "paused", label: "Paused", count: paused.length },
              ]}
            />
          ) : null}
          <SettingsSearch
            value={query}
            onChange={setQuery}
            placeholder="Search people"
            className="ml-auto w-full sm:w-[200px]"
          />
        </div>

        {loadError ? (
          <PanelError
            title="Couldn’t load everyone. This list may be out of date."
            onRetry={() => setAttempt((n) => n + 1)}
          />
        ) : null}
        <SettingsTable>
          <div data-head className="gap-3">
            <span className="min-w-0 flex-1">Name</span>
            <span className="hidden w-[120px] sm:block">
              {canManage && filter === "paused" ? "Reason" : "Last active"}
            </span>
            <span className="w-[136px] sm:w-[150px]">Role</span>
            <span className="w-7 shrink-0" />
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
                        className={cn(
                          "block truncate text-[14px] font-medium",
                          m.disabled && "text-[var(--text-secondary)]",
                        )}
                      >
                        {m.name}
                        {self ? (
                          <span className="ml-1.5 text-[12px] font-normal text-[var(--text-tertiary)]">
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
                  <span className="hidden w-[120px] truncate text-[13px] tabular-nums text-[var(--text-secondary)] sm:block">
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
                  <span className="w-[136px] sm:w-[150px]">
                    {canManage && !lockedOwner && !m.disabled ? (
                      <Select
                        className="-ml-2 whitespace-nowrap"
                        value={m.role}
                        onValueChange={(role) => void setRole(m, role)}
                        options={ALL_ROLES.filter((o) => (o.value === "owner" ? isOwner : true))}
                      />
                    ) : (
                      <span className="block truncate text-[14px] text-[var(--text-secondary)]">
                        {ALL_ROLES.find((r) => r.value === m.role)?.label ?? m.role}
                      </span>
                    )}
                  </span>
                  <span className="w-7 shrink-0">
                    <Menu>
                      <MenuTrigger asChild>
                        <button
                          type="button"
                          aria-label={`Actions for ${m.name}`}
                          className={rowActionClass}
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
          <SettingsEmpty
            icon={q ? <Search size={16} /> : <Users size={16} />}
            description={
              q
                ? "Check the spelling, or search by username."
                : filter === "paused" && canManage
                  ? "People who were removed, left or are waiting for a seat are listed here."
                  : undefined
            }
          >
            {q
              ? `No one matches “${query.trim()}”`
              : filter === "paused" && canManage
                ? "Nobody is paused"
                : "No members to show"}
          </SettingsEmpty>
        ) : null}
      </SettingsSection>
    </>
  );
}
