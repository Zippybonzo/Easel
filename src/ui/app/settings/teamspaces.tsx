"use client";

import { apiDelete, apiPatch, apiPost, apiPut } from "@/lib/fetcher";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import {
  IconPicker,
  TeamspaceIconDisplay,
  teamspaceIconToValue,
  teamspaceValueToString,
} from "@/ui/emoji-picker";
import { Input, Select } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { Grid3X3, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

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
  const [list, setList] = useState(teamspaces);
  const [name, setName] = useState("");

  return (
    <div>
      <h1 className="mb-6 text-[24px] font-bold">Teamspaces</h1>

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
        <section key={ts.id} className="mb-8 border-t border-[var(--border)] pt-4">
          <div className="mb-2 flex items-center gap-2">
            <Popover>
              <PopoverTrigger asChild disabled={!canManage}>
                <button
                  type="button"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] hover:bg-[var(--bg-hover)]"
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
                    setList((prev) => prev.map((t) => (t.id === ts.id ? { ...t, icon: str } : t)));
                    window.dispatchEvent(new Event("easel:sidebar-refresh"));
                  }}
                  onRemove={async () => {
                    await apiPatch(`/api/teamspaces/${ts.id}`, { icon: null });
                    setList((prev) => prev.map((t) => (t.id === ts.id ? { ...t, icon: null } : t)));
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
                onClick={async () => {
                  if (!confirm(`Delete ${ts.name}? Pages inside stay in the trash.`)) return;
                  await apiDelete(`/api/teamspaces/${ts.id}`);
                  setList((prev) => prev.filter((t) => t.id !== ts.id));
                  window.dispatchEvent(new Event("easel:sidebar-refresh"));
                }}
              >
                <Trash2 size={14} className="text-[var(--danger)]" />
              </Button>
            ) : null}
          </div>

          <div className="flex flex-col">
            {(ts.members ?? []).map((m: any) => (
              <div key={m.user_id} className="flex items-center gap-2 py-1">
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
                  onValueChange={async (role) => {
                    await apiPut(`/api/teamspaces/${ts.id}/members/${m.user_id}`, { role });
                    setList((prev) =>
                      prev.map((t) =>
                        t.id === ts.id
                          ? {
                              ...t,
                              members: t.members.map((x: any) =>
                                x.user_id === m.user_id ? { ...x, role } : x,
                              ),
                            }
                          : t,
                      ),
                    );
                  }}
                  options={[
                    { value: "owner", label: "Owner" },
                    { value: "editor", label: "Editor" },
                    { value: "commenter", label: "Commenter" },
                    { value: "viewer", label: "Viewer" },
                  ]}
                />
                {canManage ? (
                  <Button
                    size="iconSm"
                    variant="subtle"
                    aria-label="Remove from teamspace"
                    onClick={async () => {
                      await apiDelete(`/api/teamspaces/${ts.id}/members/${m.user_id}`);
                      setList((prev) =>
                        prev.map((t) =>
                          t.id === ts.id
                            ? {
                                ...t,
                                members: t.members.filter((x: any) => x.user_id !== m.user_id),
                              }
                            : t,
                        ),
                      );
                    }}
                  >
                    <Trash2 size={13} />
                  </Button>
                ) : null}
              </div>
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
      ))}
    </div>
  );
}
