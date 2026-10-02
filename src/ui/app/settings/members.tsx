"use client";

import { ApiError, apiDelete, apiGet, apiPatch, apiPost, apiPut } from "@/lib/fetcher";
import { pausedNote } from "@/lib/membership-labels";
import type { MenuInput } from "@/lib/menu-entries";
import { relativeTime } from "@/lib/time";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { AtSign, Loader2, RefreshCw, RotateCcw, Trash2, UserCog, UserMinus } from "@/ui/icons";
import { Select } from "@/ui/inputs";
import { EntriesContextMenu } from "@/ui/menu-entries";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import { useWorkspace } from "../providers";
import { InviteLinks } from "./invite-links";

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
  { value: "owner", label: "Owner" },
  { value: "admin", label: "Admin" },
  { value: "member", label: "Member" },
  { value: "guest", label: "Guest" },
];

const MAPPING_ROLES = ALL_ROLES.filter((o) => o.value !== "owner");

export function SeatMeter({ label, used, max }: { label: string; used: number; max: number }) {
  const pct = max > 0 ? Math.min(100, Math.round((used / max) * 100)) : 0;
  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-baseline justify-between text-[13px]">
        <span className="font-medium">{label}</span>
        <span className="text-[var(--text-secondary)]">
          {used} of {max}
        </span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--bg-active)]">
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
  mappings,
  guildRoles,
  canManage,
  isOwner,
  seats: initialSeats,
  discordLinked = true,
}: {
  members: Member[];
  mappings: any[];
  guildRoles: { id: string; name: string }[];
  canManage: boolean;
  isOwner: boolean;
  seats?: SeatUsage | null;
  discordLinked?: boolean;
}) {
  const { toast } = useToast();
  const { user: me } = useWorkspace();
  const [list, setList] = useState(members);
  const [seats, setSeats] = useState<SeatUsage | null>(initialSeats ?? null);
  const [roleMappings, setRoleMappings] = useState(mappings);
  const [syncing, setSyncing] = useState(false);
  const [filter, setFilter] = useState<"active" | "paused">("active");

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
  const shown = canManage && filter === "paused" ? paused : active;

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

  const changeMapping = async (mapping: any, workspaceRole: string) => {
    await apiPut("/api/role-mappings", {
      discordRoleId: mapping.discordRoleId,
      workspaceRole,
    });
    setRoleMappings((prev: any[]) =>
      prev.map((x) => (x.discordRoleId === mapping.discordRoleId ? { ...x, workspaceRole } : x)),
    );
  };

  const removeMapping = async (mapping: any) => {
    await apiDelete(`/api/role-mappings?discordRoleId=${mapping.discordRoleId}`);
    setRoleMappings((prev: any[]) => prev.filter((x) => x.discordRoleId !== mapping.discordRoleId));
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
    canManage &&
      !lockedOwner &&
      !m.disabled && {
        type: "sub",
        label: "Change role",
        icon: <UserCog size={15} />,
        entries: [
          {
            type: "radios",
            value: m.role,
            onChange: async (role) => {
              if (await change(m, { role }, { role, roleSource: "manual" }))
                toast(`${m.name} is now ${role}`);
            },
            options: ALL_ROLES.filter((o) => (o.value === "owner" ? isOwner : true)),
          },
        ],
      },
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
        label: m.disabled ? "Restore member" : "Remove member",
        icon: m.disabled ? <RotateCcw size={15} /> : <UserMinus size={15} />,
        danger: !m.disabled,
        onSelect: () => void setDisabled(m),
      },
  ];

  return (
    <div>
      <div className="mb-4 flex items-center gap-2">
        {canManage && discordLinked ? (
          <Button
            size="sm"
            variant="subtle"
            className="ml-auto"
            disabled={syncing}
            onClick={async () => {
              setSyncing(true);
              try {
                const res = await apiPost<{ synced: number; removed: number }>(
                  "/api/members/resync-roles",
                );
                toast(`Synced ${res.synced} members, paused ${res.removed}`);
              } finally {
                setSyncing(false);
              }
            }}
          >
            {syncing ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
            Resync Discord roles
          </Button>
        ) : null}
      </div>

      {canManage && seats ? (
        <div className="mb-5 rounded-[10px] bg-[var(--bg-hover)] p-3">
          <div className="flex gap-6">
            <SeatMeter label="Member seats" used={seats.members} max={seats.maxMembers} />
            <SeatMeter label="Guest seats" used={seats.guests} max={seats.maxGuests} />
          </div>
          <p className="mt-2 text-[12px] text-[var(--text-tertiary)]">
            Seat limits are set by the Easel platform admins.
          </p>
        </div>
      ) : null}

      {canManage ? <InviteLinks discordLinked={discordLinked} /> : null}

      {canManage ? (
        <div className="mb-2 flex items-center gap-1">
          {(
            [
              ["active", `Active (${active.length})`],
              ["paused", `Paused (${paused.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              type="button"
              key={id}
              onClick={() => setFilter(id)}
              className={`easel-hover h-7 rounded-[8px] px-2.5 text-[13px] font-medium ${
                filter === id
                  ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}

      <table className="w-full text-[14px]">
        <thead>
          <tr className="border-b border-[var(--border)] text-left text-[12px] uppercase tracking-wide text-[var(--text-tertiary)]">
            <th className="py-2 font-semibold">Member</th>
            <th className="py-2 font-semibold">
              {canManage && filter === "paused" ? "Reason" : "Last active"}
            </th>
            <th className="py-2 font-semibold">Role</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {shown.map((m) => {
            const lockedOwner = m.role === "owner" && !isOwner;
            const self = m.id === me.id;
            return (
              <EntriesContextMenu key={m.id} entries={memberEntries(m, lockedOwner, self)}>
                <tr className="border-b border-[var(--border)]">
                  <td className="py-2">
                    <span className="flex items-center gap-2">
                      <Avatar name={m.name} src={m.avatarUrl} userId={m.id} size={26} />
                      <span className="min-w-0">
                        <span
                          className={`block truncate ${m.disabled ? "line-through opacity-60" : ""}`}
                        >
                          {m.name}
                        </span>
                        <span className="block truncate text-[12px] text-[var(--text-tertiary)]">
                          @{m.username}
                          {canManage && m.roleSource
                            ? ` · ${SOURCE_LABELS[m.roleSource] ?? m.roleSource}`
                            : ""}
                        </span>
                      </span>
                    </span>
                  </td>
                  <td className="py-2 text-[12px] text-[var(--text-tertiary)]">
                    {canManage && filter === "paused"
                      ? (pausedNote({
                          status: "active",
                          membershipStatus: m.status ?? "removed",
                          membershipReason: m.statusReason ?? null,
                        }) ?? "Paused")
                      : m.lastSeenAt
                        ? relativeTime(m.lastSeenAt)
                        : "never"}
                  </td>
                  <td className="py-2">
                    <Select
                      value={m.role}
                      disabled={!canManage || lockedOwner || m.disabled}
                      onValueChange={async (role) => {
                        if (await change(m, { role }, { role, roleSource: "manual" }))
                          toast(`${m.name} is now ${role}`);
                      }}
                      options={ALL_ROLES.filter((o) => (o.value === "owner" ? isOwner : true))}
                    />
                  </td>
                  <td className="py-2 text-right">
                    {canManage && !lockedOwner && !self ? (
                      <Button
                        size="iconSm"
                        variant="subtle"
                        aria-label={m.disabled ? "Restore member" : "Remove member"}
                        onClick={() => void setDisabled(m)}
                      >
                        {m.disabled ? (
                          <RotateCcw size={14} />
                        ) : (
                          <Trash2 size={14} className="text-[var(--danger)]" />
                        )}
                      </Button>
                    ) : null}
                  </td>
                </tr>
              </EntriesContextMenu>
            );
          })}
        </tbody>
      </table>
      {!shown.length ? (
        <p className="py-4 text-[13px] text-[var(--text-tertiary)]">
          {filter === "paused" && canManage ? "Nobody is paused." : "No members to show."}
        </p>
      ) : null}

      {canManage && discordLinked ? (
        <section className="mt-10 border-t border-[var(--border)] pt-5">
          <h2 className="mb-1 text-[15px] font-semibold">Discord role mapping</h2>
          <p className="mb-3 text-[13px] text-[var(--text-secondary)]">
            Map a Discord role to a workspace role. The highest mapped role wins, and roles resync
            hourly. Owners and people with Manage Server are set from Discord.
          </p>
          {roleMappings.map((mapping: any) => (
            <EntriesContextMenu
              key={mapping.discordRoleId}
              entries={[
                {
                  type: "sub",
                  label: "Change role",
                  icon: <UserCog size={15} />,
                  entries: [
                    {
                      type: "radios",
                      value: mapping.workspaceRole,
                      onChange: (workspaceRole) => void changeMapping(mapping, workspaceRole),
                      options: MAPPING_ROLES,
                    },
                  ],
                },
                { type: "separator" },
                {
                  type: "item",
                  label: "Remove mapping",
                  icon: <Trash2 size={15} />,
                  danger: true,
                  onSelect: () => void removeMapping(mapping),
                },
              ]}
            >
              <div className="flex items-center gap-2 border-b border-[var(--border)] py-2">
                <span className="min-w-0 flex-1 truncate text-[14px]">
                  {guildRoles.find((r) => r.id === mapping.discordRoleId)?.name ??
                    mapping.label ??
                    mapping.discordRoleId}
                </span>
                <Select
                  value={mapping.workspaceRole}
                  onValueChange={(workspaceRole) => void changeMapping(mapping, workspaceRole)}
                  options={MAPPING_ROLES}
                />
                <Button
                  size="iconSm"
                  variant="subtle"
                  aria-label="Remove mapping"
                  onClick={() => void removeMapping(mapping)}
                >
                  <Trash2 size={14} />
                </Button>
              </div>
            </EntriesContextMenu>
          ))}
          {guildRoles.length ? (
            <div className="mt-3 flex items-center gap-2">
              <Select
                value=""
                placeholder="Add a Discord role"
                onValueChange={async (discordRoleId) => {
                  await apiPut("/api/role-mappings", {
                    discordRoleId,
                    workspaceRole: "member",
                    label: guildRoles.find((r) => r.id === discordRoleId)?.name,
                  });
                  setRoleMappings((prev: any[]) => [
                    ...prev,
                    { discordRoleId, workspaceRole: "member" },
                  ]);
                }}
                className="border border-[var(--border-strong)]"
                options={guildRoles
                  .filter((r) => !roleMappings.some((m: any) => m.discordRoleId === r.id))
                  .map((r) => ({ value: r.id, label: r.name }))}
              />
            </div>
          ) : (
            <p className="mt-2 text-[13px] text-[var(--text-tertiary)]">
              The bot needs to be in your server to list its roles.
            </p>
          )}
        </section>
      ) : null}
    </div>
  );
}
