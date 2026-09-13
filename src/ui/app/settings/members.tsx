"use client";

import { apiDelete, apiPatch, apiPost, apiPut } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { Select } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { Loader2, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useState } from "react";

type Member = {
  id: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  email: string | null;
  role: string;
  disabled: boolean;
  lastSeenAt: string | null;
};

export function MembersSettings({
  members,
  mappings,
  guildRoles,
  canManage,
  isOwner,
}: {
  members: Member[];
  mappings: any[];
  guildRoles: { id: string; name: string }[];
  canManage: boolean;
  isOwner: boolean;
}) {
  const { toast } = useToast();
  const [list, setList] = useState(members);
  const [roleMappings, setRoleMappings] = useState(mappings);
  const [syncing, setSyncing] = useState(false);

  const roleOptions = [
    { value: "owner", label: "Owner" },
    { value: "admin", label: "Admin" },
    { value: "member", label: "Member" },
    { value: "guest", label: "Guest" },
  ].filter((o) => (o.value === "owner" ? isOwner : true));

  return (
    <div>
      <div className="mb-6 flex items-center gap-2">
        <h1 className="text-[24px] font-bold">Members</h1>
        {canManage ? (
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
                toast(`Synced ${res.synced} members, disabled ${res.removed}`);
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

      <table className="w-full text-[14px]">
        <thead>
          <tr className="border-b border-[var(--border)] text-left text-[12px] uppercase tracking-wide text-[var(--text-tertiary)]">
            <th className="py-2 font-semibold">Member</th>
            <th className="py-2 font-semibold">Last seen</th>
            <th className="py-2 font-semibold">Role</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {list.map((m) => (
            <tr key={m.id} className="border-b border-[var(--border)]">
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
                    </span>
                  </span>
                </span>
              </td>
              <td className="py-2 text-[12px] text-[var(--text-tertiary)]">
                {m.lastSeenAt ? relativeTime(m.lastSeenAt) : "never"}
              </td>
              <td className="py-2">
                <Select
                  value={m.role}
                  disabled={!canManage}
                  onValueChange={async (role) => {
                    await apiPatch(`/api/members/${m.id}`, { role });
                    setList((prev) => prev.map((x) => (x.id === m.id ? { ...x, role } : x)));
                    toast(`${m.name} is now ${role}`);
                  }}
                  options={roleOptions}
                />
              </td>
              <td className="py-2 text-right">
                {canManage ? (
                  <Button
                    size="iconSm"
                    variant="subtle"
                    aria-label={m.disabled ? "Re-enable member" : "Disable member"}
                    onClick={async () => {
                      await apiPatch(`/api/members/${m.id}`, { disabled: !m.disabled });
                      setList((prev) =>
                        prev.map((x) => (x.id === m.id ? { ...x, disabled: !x.disabled } : x)),
                      );
                    }}
                  >
                    <Trash2 size={14} className={m.disabled ? "" : "text-[var(--danger)]"} />
                  </Button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {canManage ? (
        <section className="mt-10 border-t border-[var(--border)] pt-5">
          <h2 className="mb-1 text-[15px] font-semibold">Discord role mapping</h2>
          <p className="mb-3 text-[13px] text-[var(--text-secondary)]">
            Map a Discord role to a workspace role. The highest mapped role wins, and roles resync
            hourly.
          </p>
          {roleMappings.map((mapping: any) => (
            <div
              key={mapping.discordRoleId}
              className="flex items-center gap-2 border-b border-[var(--border)] py-2"
            >
              <span className="min-w-0 flex-1 truncate text-[14px]">
                {guildRoles.find((r) => r.id === mapping.discordRoleId)?.name ??
                  mapping.label ??
                  mapping.discordRoleId}
              </span>
              <Select
                value={mapping.workspaceRole}
                onValueChange={async (workspaceRole) => {
                  await apiPut("/api/role-mappings", {
                    discordRoleId: mapping.discordRoleId,
                    workspaceRole,
                  });
                  setRoleMappings((prev: any[]) =>
                    prev.map((x) =>
                      x.discordRoleId === mapping.discordRoleId ? { ...x, workspaceRole } : x,
                    ),
                  );
                }}
                options={roleOptions}
              />
              <Button
                size="iconSm"
                variant="subtle"
                aria-label="Remove mapping"
                onClick={async () => {
                  await apiDelete(`/api/role-mappings?discordRoleId=${mapping.discordRoleId}`);
                  setRoleMappings((prev: any[]) =>
                    prev.filter((x) => x.discordRoleId !== mapping.discordRoleId),
                  );
                }}
              >
                <Trash2 size={14} />
              </Button>
            </div>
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
              Set DISCORD_BOT_TOKEN to list the roles in your server.
            </p>
          )}
        </section>
      ) : null}
    </div>
  );
}
