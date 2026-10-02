"use client";

import { apiDelete, apiPatch, apiPost, apiPut } from "@/lib/fetcher";
import type { MenuInput } from "@/lib/menu-entries";
import { workspacePath } from "@/lib/paths";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import {
  IconPicker,
  TeamspaceIconDisplay,
  teamspaceIconToValue,
  teamspaceValueToString,
} from "@/ui/emoji-picker";
import { Grid3X3, Link2, Plus, Trash2, UserCog, UserMinus } from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import { EntriesContextMenu } from "@/ui/menu-entries";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { useState } from "react";
import { useWorkspace } from "../providers";

const MEMBER_ROLES = [
  { value: "owner", label: "Owner" },
  { value: "editor", label: "Editor" },
  { value: "commenter", label: "Commenter" },
  { value: "viewer", label: "Viewer" },
];

export function TeamspaceSettings({
  teamspaces,
  members,
  canManage,
}: {
  teamspaces: any[];
  members: { id: string; name: string; avatarUrl: string | null }[];
  canManage: boolean;
}) {
  const { toast } = useToast();
  const { workspace } = useWorkspace();
  const [list, setList] = useState(teamspaces);
  const [name, setName] = useState("");

  const setMemberRole = async (ts: any, userId: string, role: string) => {
    await apiPut(`/api/teamspaces/${ts.id}/members/${userId}`, { role });
    setList((prev) =>
      prev.map((t) =>
        t.id === ts.id
          ? {
              ...t,
              members: t.members.map((x: any) => (x.user_id === userId ? { ...x, role } : x)),
            }
          : t,
      ),
    );
  };

  const removeMember = async (ts: any, userId: string) => {
    await apiDelete(`/api/teamspaces/${ts.id}/members/${userId}`);
    setList((prev) =>
      prev.map((t) =>
        t.id === ts.id ? { ...t, members: t.members.filter((x: any) => x.user_id !== userId) } : t,
      ),
    );
  };

  const deleteTeamspace = async (ts: any) => {
    if (!confirm(`Delete ${ts.name}? Pages inside stay in the trash.`)) return;
    await apiDelete(`/api/teamspaces/${ts.id}`);
    setList((prev) => prev.filter((t) => t.id !== ts.id));
    window.dispatchEvent(new Event("easel:sidebar-refresh"));
  };

  const teamspaceEntries = (ts: any): MenuInput[] => [
    {
      type: "item",
      label: "Copy link",
      icon: <Link2 size={15} />,
      onSelect: () =>
        void navigator.clipboard
          .writeText(
            `${location.origin}${workspacePath(workspace.slug, `settings/teamspaces/${ts.id}`)}`,
          )
          .then(() => toast("Link copied"))
          .catch(() => toast("The link could not be copied", { tone: "error" })),
    },
    canManage && { type: "separator" },
    canManage && {
      type: "item",
      label: "Delete teamspace",
      icon: <Trash2 size={15} />,
      danger: true,
      onSelect: () => void deleteTeamspace(ts),
    },
  ];

  const memberEntries = (ts: any, m: any): MenuInput[] => [
    canManage && {
      type: "sub",
      label: "Change role",
      icon: <UserCog size={15} />,
      entries: [
        {
          type: "radios",
          value: m.role,
          onChange: (role) => void setMemberRole(ts, m.user_id, role),
          options: MEMBER_ROLES,
        },
      ],
    },
    canManage && { type: "separator" },
    canManage && {
      type: "item",
      label: "Remove from teamspace",
      icon: <UserMinus size={15} />,
      danger: true,
      onSelect: () => void removeMember(ts, m.user_id),
    },
  ];

  return (
    <div>
      {canManage ? (
        <form
          className="mb-6 flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!name.trim()) return;
            const res = await apiPost<{ teamspace: any }>("/api/teamspaces", { name: name.trim() });
            setList((prev) => [...prev, { ...res.teamspace, members: [] }]);
            setName("");
            window.dispatchEvent(new Event("easel:sidebar-refresh"));
            toast("Teamspace created");
          }}
        >
          <Input
            placeholder="New teamspace name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Button size="sm" variant="primary" type="submit">
            <Plus size={14} /> Create
          </Button>
        </form>
      ) : null}

      {list.map((ts) => (
        <EntriesContextMenu key={ts.id} entries={teamspaceEntries(ts)}>
          <section className="mb-8 border-t border-[var(--border)] pt-4">
            <div className="mb-2 flex items-center gap-2">
              <Popover>
                <PopoverTrigger asChild disabled={!canManage}>
                  <button
                    type="button"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] hover:bg-[var(--bg-hover)]"
                    title="Change icon"
                  >
                    {ts.icon ? (
                      <TeamspaceIconDisplay icon={ts.icon} size={20} />
                    ) : (
                      <Grid3X3 size={18} className="text-[var(--text-tertiary)]" />
                    )}
                  </button>
                </PopoverTrigger>
                <PopoverContent>
                  <IconPicker
                    value={teamspaceIconToValue(ts.icon)}
                    onChange={async (next) => {
                      const str = teamspaceValueToString(next);
                      await apiPatch(`/api/teamspaces/${ts.id}`, { icon: str });
                      setList((prev) =>
                        prev.map((t) => (t.id === ts.id ? { ...t, icon: str } : t)),
                      );
                      window.dispatchEvent(new Event("easel:sidebar-refresh"));
                    }}
                    onRemove={async () => {
                      await apiPatch(`/api/teamspaces/${ts.id}`, { icon: null });
                      setList((prev) =>
                        prev.map((t) => (t.id === ts.id ? { ...t, icon: null } : t)),
                      );
                      window.dispatchEvent(new Event("easel:sidebar-refresh"));
                    }}
                  />
                </PopoverContent>
              </Popover>
              <Input
                className="max-w-[240px]"
                defaultValue={ts.name}
                disabled={!canManage}
                onBlur={(e) => apiPatch(`/api/teamspaces/${ts.id}`, { name: e.target.value })}
              />
              <Select
                value={ts.access}
                disabled={!canManage}
                onValueChange={async (access) => {
                  await apiPatch(`/api/teamspaces/${ts.id}`, { access });
                  setList((prev) => prev.map((t) => (t.id === ts.id ? { ...t, access } : t)));
                }}
                options={[
                  { value: "open", label: "Open — everyone can join" },
                  { value: "closed", label: "Closed — visible, join by invite" },
                  { value: "private", label: "Private — members only" },
                ]}
              />
              <Select
                value={ts.defaultRole}
                disabled={!canManage}
                onValueChange={async (defaultRole) => {
                  await apiPatch(`/api/teamspaces/${ts.id}`, { defaultRole });
                  setList((prev) => prev.map((t) => (t.id === ts.id ? { ...t, defaultRole } : t)));
                }}
                options={[
                  { value: "editor", label: "Members can edit" },
                  { value: "commenter", label: "Members can comment" },
                  { value: "viewer", label: "Members can view" },
                ]}
              />
              {canManage ? (
                <Button
                  size="iconSm"
                  variant="subtle"
                  className="ml-auto"
                  aria-label="Delete teamspace"
                  onClick={() => void deleteTeamspace(ts)}
                >
                  <Trash2 size={14} className="text-[var(--danger)]" />
                </Button>
              ) : null}
            </div>

            <div className="flex flex-col">
              {(ts.members ?? []).map((m: any) => (
                <EntriesContextMenu key={m.user_id} entries={memberEntries(ts, m)}>
                  <div className="flex items-center gap-2 py-1">
                    <Avatar
                      name={m.global_name || m.username}
                      src={m.avatar_url}
                      userId={m.user_id}
                      size={22}
                    />
                    <span className="min-w-0 flex-1 truncate text-[14px]">
                      {m.global_name || m.username}
                    </span>
                    <Select
                      value={m.role}
                      disabled={!canManage}
                      onValueChange={(role) => void setMemberRole(ts, m.user_id, role)}
                      options={MEMBER_ROLES}
                    />
                    {canManage ? (
                      <Button
                        size="iconSm"
                        variant="subtle"
                        aria-label="Remove from teamspace"
                        onClick={() => void removeMember(ts, m.user_id)}
                      >
                        <Trash2 size={13} />
                      </Button>
                    ) : null}
                  </div>
                </EntriesContextMenu>
              ))}
            </div>

            {canManage
              ? (() => {
                  const available = members
                    .filter((m) => !(ts.members ?? []).some((x: any) => x.user_id === m.id))
                    .map((m) => ({ value: m.id, label: m.name }));
                  return available.length ? (
                    <Select
                      key={`${ts.id}-${available.length}`}
                      className="mt-2 border border-[var(--border-strong)] bg-[var(--bg-primary)]"
                      value=""
                      placeholder="Add a member"
                      onValueChange={async (userId) => {
                        await apiPut(`/api/teamspaces/${ts.id}/members/${userId}`, {
                          role: "editor",
                        });
                        const member = members.find((m) => m.id === userId)!;
                        setList((prev) =>
                          prev.map((t) =>
                            t.id === ts.id
                              ? {
                                  ...t,
                                  members: [
                                    ...t.members,
                                    {
                                      user_id: userId,
                                      username: member.name,
                                      global_name: member.name,
                                      avatar_url: member.avatarUrl,
                                      role: "editor",
                                    },
                                  ],
                                }
                              : t,
                          ),
                        );
                      }}
                      options={available}
                    />
                  ) : (
                    <p className="mt-2 text-[13px] text-[var(--text-tertiary)]">
                      All members are already in this teamspace
                    </p>
                  );
                })()
              : null}
          </section>
        </EntriesContextMenu>
      ))}
    </div>
  );
}
