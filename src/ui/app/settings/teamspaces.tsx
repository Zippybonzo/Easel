"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiDelete, apiGet, apiPatch, apiPut } from "@/lib/fetcher";
import type { MenuInput } from "@/lib/menu-entries";
import { workspacePath } from "@/lib/paths";
import { relativeTime } from "@/lib/time";
import { Avatar, AvatarStack } from "@/ui/avatar";
import { Button, iconButtonClass } from "@/ui/button";
import {
  IconPicker,
  TeamspaceIconDisplay,
  teamspaceIconToValue,
  teamspaceValueToString,
} from "@/ui/emoji-picker";
import {
  ChevronRight,
  Grid3X3,
  Inbox,
  Link2,
  MoreHorizontal,
  RotateCcw,
  Star,
  StarOff,
  Trash2,
  UserMinus,
} from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import { Menu, MenuContent, MenuTrigger } from "@/ui/menu";
import { EntriesContextMenu, MenuEntries } from "@/ui/menu-entries";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import { useWorkspace } from "../providers";
import {
  SettingsEmpty,
  SettingsRow,
  SettingsSection,
  SettingsSkeleton,
  SettingsTable,
} from "./primitives";
import { usePolicy } from "./use-policy";

const MEMBER_ROLES = [
  { value: "owner", label: "Teamspace owner" },
  { value: "editor", label: "Can edit" },
  { value: "commenter", label: "Can comment" },
  { value: "viewer", label: "Can view" },
];

const ACCESS_OPTIONS = [
  { value: "open", label: "Open" },
  { value: "closed", label: "Closed" },
  { value: "private", label: "Private" },
];

const ACCESS_HINT: Record<string, string> = {
  open: "Anyone in the workspace can see and join it.",
  closed: "Visible to everyone, joined by invite.",
  private: "Only members can see it.",
};

type MemberLite = { id: string; name: string; avatarUrl: string | null };

type TeamspaceMember = {
  user_id: string;
  username: string;
  global_name: string | null;
  avatar_url: string | null;
  role: string;
};

/** The editable details of one teamspace: icon, name, access, default role and members. */
export function TeamspaceEditor({
  ts,
  members,
  canManage,
  onChange,
}: {
  ts: any;
  members: MemberLite[];
  canManage: boolean;
  onChange: (next: any) => void;
}) {
  const { toast } = useToast();
  const list: TeamspaceMember[] = ts.members ?? [];

  const patch = async (body: Record<string, unknown>) => {
    try {
      await apiPatch(`/api/teamspaces/${ts.id}`, body);
      onChange({ ...ts, ...body });
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not save", { tone: "error" });
    }
  };

  const setMemberRole = async (userId: string, role: string) => {
    try {
      await apiPut(`/api/teamspaces/${ts.id}/members/${userId}`, { role });
      onChange({ ...ts, members: list.map((x) => (x.user_id === userId ? { ...x, role } : x)) });
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not change the role", { tone: "error" });
    }
  };

  const removeMember = async (userId: string) => {
    try {
      await apiDelete(`/api/teamspaces/${ts.id}/members/${userId}`);
      onChange({ ...ts, members: list.filter((x) => x.user_id !== userId) });
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not remove them", { tone: "error" });
    }
  };

  const addMember = async (userId: string) => {
    try {
      await apiPut(`/api/teamspaces/${ts.id}/members/${userId}`, { role: "editor" });
      const m = members.find((x) => x.id === userId)!;
      onChange({
        ...ts,
        members: [
          ...list,
          {
            user_id: userId,
            username: m.name,
            global_name: m.name,
            avatar_url: m.avatarUrl,
            role: "editor",
          },
        ],
      });
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not add them", { tone: "error" });
    }
  };

  const memberEntries = (m: TeamspaceMember): MenuInput[] => [
    canManage && {
      type: "item",
      label: "Remove from teamspace",
      icon: <UserMinus size={15} />,
      danger: true,
      onSelect: () => void removeMember(m.user_id),
    },
  ];

  const available = members
    .filter((m) => !list.some((x) => x.user_id === m.id))
    .map((m) => ({ value: m.id, label: m.name }));

  return (
    <div className="flex flex-col">
      <SettingsRow
        label="Name and icon"
        control={
          <span className="flex items-center gap-1.5">
            <Popover>
              <PopoverTrigger asChild disabled={!canManage}>
                <button
                  type="button"
                  className="easel-hover flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] hover:bg-[var(--bg-hover)]"
                  aria-label="Change icon"
                >
                  {ts.icon ? (
                    <TeamspaceIconDisplay icon={ts.icon} size={18} />
                  ) : (
                    <Grid3X3 size={16} className="text-[var(--text-tertiary)]" />
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent>
                <IconPicker
                  value={teamspaceIconToValue(ts.icon)}
                  onChange={(next) => void patch({ icon: teamspaceValueToString(next) })}
                  onRemove={() => void patch({ icon: null })}
                />
              </PopoverContent>
            </Popover>
            <Input
              className="w-[200px]"
              aria-label="Teamspace name"
              defaultValue={ts.name}
              disabled={!canManage}
              maxLength={120}
              onBlur={(e) => {
                const name = e.target.value.trim();
                if (name && name !== ts.name) void patch({ name });
              }}
            />
          </span>
        }
      />
      <SettingsRow
        label="Access"
        description={ACCESS_HINT[ts.access]}
        control={
          <Select
            value={ts.access}
            disabled={!canManage}
            onValueChange={(access) => void patch({ access })}
            options={ACCESS_OPTIONS}
          />
        }
      />
      <SettingsRow
        label="Default permission"
        description="What members can do with pages in this teamspace."
        control={
          <Select
            value={ts.defaultRole}
            disabled={!canManage}
            onValueChange={(defaultRole) => void patch({ defaultRole })}
            options={MEMBER_ROLES.filter((r) => r.value !== "owner")}
          />
        }
      />
      <div className="pt-2 text-[12px] font-medium text-[var(--text-secondary)]">
        Members ({list.length})
      </div>
      <SettingsTable>
        {list.map((m) => (
          <EntriesContextMenu key={m.user_id} entries={memberEntries(m)}>
            <div data-tr className="min-h-[40px] gap-2.5">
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
                onValueChange={(role) => void setMemberRole(m.user_id, role)}
                options={MEMBER_ROLES}
              />
              {canManage ? (
                <button
                  type="button"
                  className={iconButtonClass}
                  aria-label={`Remove ${m.global_name || m.username}`}
                  onClick={() => void removeMember(m.user_id)}
                >
                  <UserMinus size={15} />
                </button>
              ) : null}
            </div>
          </EntriesContextMenu>
        ))}
      </SettingsTable>
      {canManage && available.length ? (
        <div className="pt-1">
          <Select
            key={`${ts.id}-${available.length}`}
            className="-ml-2 text-[var(--text-secondary)]"
            value=""
            placeholder="Add a member"
            onValueChange={(userId) => void addMember(userId)}
            options={available}
          />
        </div>
      ) : null}
    </div>
  );
}

/** Teamspaces the viewer can see, each with its own editor. Used for non-admins and /settings/teamspaces. */
export function TeamspaceSettings({
  teamspaces,
  members,
  canManage,
}: {
  teamspaces: any[];
  members: MemberLite[];
  canManage: boolean;
}) {
  const { user } = useWorkspace();
  const [list, setList] = useState(teamspaces);
  if (!list.length) return <SettingsEmpty>You are not in any teamspaces yet.</SettingsEmpty>;
  return (
    <>
      {list.map((ts) => {
        const own =
          canManage ||
          (ts.members ?? []).some((m: any) => m.user_id === user.id && m.role === "owner");
        return (
          <SettingsSection
            key={ts.id}
            title={
              <span className="flex items-center gap-2">
                {ts.icon ? <TeamspaceIconDisplay icon={ts.icon} size={16} /> : null}
                {ts.name}
              </span>
            }
          >
            <TeamspaceEditor
              ts={ts}
              members={members}
              canManage={own}
              onChange={(next) => setList((prev) => prev.map((t) => (t.id === ts.id ? next : t)))}
            />
          </SettingsSection>
        );
      })}
    </>
  );
}

type AdminTeamspace = {
  id: string;
  name: string;
  icon: string | null;
  description: string | null;
  access: string;
  defaultRole: string;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  memberCount: number;
  pageCount: number;
  isDefault: boolean;
  owners: MemberLite[];
};

export function TeamspacesAdmin({ members }: { members: MemberLite[] }) {
  const { toast } = useToast();
  const { workspace } = useWorkspace();
  const { policy, update } = usePolicy();
  const [list, setList] = useState<AdminTeamspace[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [showArchived, setShowArchived] = useState(false);

  const load = () =>
    apiGet<{ teamspaces: AdminTeamspace[] }>("/api/workspace/teamspaces")
      .then((r) => setList(r.teamspaces))
      .catch(() => setList([]));

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (!open) return;
    setDetail(null);
    const base = list?.find((t) => t.id === open);
    apiGet<{ members: TeamspaceMember[] }>(`/api/teamspaces/${open}`)
      .then((r) => setDetail({ ...base, members: r.members }))
      .catch(() => setDetail({ ...base, members: [] }));
  }, [open]);

  const defaults = policy?.defaultTeamspaceIds ?? [];

  const toggleDefault = async (ts: AdminTeamspace) => {
    const next = defaults.includes(ts.id)
      ? defaults.filter((id) => id !== ts.id)
      : [...defaults, ts.id];
    if (await update({ defaultTeamspaceIds: next }))
      setList((prev) =>
        (prev ?? []).map((t) => (t.id === ts.id ? { ...t, isDefault: next.includes(t.id) } : t)),
      );
  };

  const setArchived = async (ts: AdminTeamspace, archived: boolean) => {
    try {
      await apiPatch(`/api/teamspaces/${ts.id}`, { archived });
      setList((prev) => (prev ?? []).map((t) => (t.id === ts.id ? { ...t, archived } : t)));
      if (archived && defaults.includes(ts.id))
        await update({ defaultTeamspaceIds: defaults.filter((id) => id !== ts.id) });
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
      toast(archived ? `${ts.name} archived` : `${ts.name} restored`);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not update the teamspace", {
        tone: "error",
      });
    }
  };

  const remove = async (ts: AdminTeamspace) => {
    if (!confirm(`Delete ${ts.name}? Its pages move to the trash.`)) return;
    try {
      await apiDelete(`/api/teamspaces/${ts.id}`);
      setList((prev) => (prev ?? []).filter((t) => t.id !== ts.id));
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not delete the teamspace", {
        tone: "error",
      });
    }
  };

  const entries = (ts: AdminTeamspace): MenuInput[] => [
    !ts.archived && {
      type: "item",
      label: ts.isDefault ? "Remove from defaults" : "Make default",
      icon: ts.isDefault ? <StarOff size={15} /> : <Star size={15} />,
      disabled: ts.access === "private",
      onSelect: () => void toggleDefault(ts),
    },
    !ts.archived && {
      type: "item",
      label: "Copy link",
      icon: <Link2 size={15} />,
      onSelect: () =>
        void navigator.clipboard
          .writeText(`${location.origin}${workspacePath(workspace.slug, `teamspaces/${ts.id}`)}`)
          .then(() => toast("Link copied"))
          .catch(() => {}),
    },
    {
      type: "item",
      label: ts.archived ? "Restore teamspace" : "Archive teamspace",
      icon: ts.archived ? <RotateCcw size={15} /> : <Inbox size={15} />,
      onSelect: () => void setArchived(ts, !ts.archived),
    },
    { type: "separator" },
    {
      type: "item",
      label: "Delete teamspace",
      icon: <Trash2 size={15} />,
      danger: true,
      onSelect: () => void remove(ts),
    },
  ];

  const active = (list ?? []).filter((t) => !t.archived);
  const archived = (list ?? []).filter((t) => t.archived);
  const shown = showArchived ? archived : active;
  const openOptions = active.filter((t) => t.access !== "private");

  return (
    <>
      <SettingsSection title="Settings">
        {policy ? (
          <>
            <SettingsRow
              label="Who can create teamspaces"
              control={
                <Select
                  value={policy.teamspaceCreation}
                  onValueChange={(v) =>
                    void update({ teamspaceCreation: v as typeof policy.teamspaceCreation })
                  }
                  options={[
                    { value: "members", label: "Any member" },
                    { value: "admins", label: "Only admins" },
                  ]}
                />
              }
            />
            <SettingsRow
              label="Default teamspaces"
              description="New members join these automatically, whether they arrive from Discord or an invite link."
              control={
                <Menu>
                  <MenuTrigger asChild>
                    <button
                      type="button"
                      className="easel-hover flex h-7 max-w-[260px] items-center gap-1 rounded-[8px] px-2 text-[14px] hover:bg-[var(--bg-hover)]"
                    >
                      <span className="truncate">
                        {defaults.length
                          ? active
                              .filter((t) => defaults.includes(t.id))
                              .map((t) => t.name)
                              .join(", ") || "None"
                          : "None"}
                      </span>
                      <ChevronRight size={14} className="rotate-90 text-[var(--text-tertiary)]" />
                    </button>
                  </MenuTrigger>
                  <MenuContent align="end" className="min-w-[220px]">
                    <MenuEntries
                      entries={
                        openOptions.length
                          ? openOptions.map((t) => ({
                              type: "check" as const,
                              label: t.name,
                              checked: defaults.includes(t.id),
                              onChange: () => void toggleDefault(t),
                            }))
                          : [{ type: "label" as const, label: "No open or closed teamspaces" }]
                      }
                    />
                  </MenuContent>
                </Menu>
              }
            />
          </>
        ) : (
          <SettingsSkeleton />
        )}
      </SettingsSection>

      <SettingsSection
        title="All teamspaces"
        actions={
          archived.length ? (
            <div className="flex items-center gap-0.5" role="tablist" aria-label="Teamspace status">
              {(
                [
                  [false, "Active", active.length],
                  [true, "Archived", archived.length],
                ] as const
              ).map(([value, label, count]) => (
                <button
                  key={label}
                  type="button"
                  role="tab"
                  aria-selected={showArchived === value}
                  onClick={() => setShowArchived(value)}
                  className={cn(
                    "easel-hover h-7 rounded-[8px] px-2 text-[14px]",
                    showArchived === value
                      ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
                  )}
                >
                  {label} <span className="text-[var(--text-tertiary)]">{count}</span>
                </button>
              ))}
            </div>
          ) : null
        }
      >
        {list === null ? (
          <SettingsSkeleton />
        ) : shown.length ? (
          <SettingsTable>
            <div data-head className="gap-3">
              <span className="min-w-0 flex-1">Teamspace</span>
              <span className="hidden w-[120px] md:block">Owners</span>
              <span className="hidden w-[70px] text-right sm:block">Members</span>
              <span className="w-[80px]">Access</span>
              <span className="w-7" />
            </div>
            {shown.map((ts) => (
              <div key={ts.id} className="border-b border-[var(--border)] last:border-b-0">
                <EntriesContextMenu entries={entries(ts)}>
                  <div data-tr className="gap-3 border-b-0">
                    <button
                      type="button"
                      onClick={() => setOpen((o) => (o === ts.id ? null : ts.id))}
                      aria-expanded={open === ts.id}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <ChevronRight
                        size={14}
                        className="easel-chevron shrink-0 text-[var(--text-tertiary)]"
                        data-open={open === ts.id}
                      />
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                        {ts.icon ? (
                          <TeamspaceIconDisplay icon={ts.icon} size={16} />
                        ) : (
                          <Grid3X3 size={15} className="text-[var(--text-tertiary)]" />
                        )}
                      </span>
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 text-[14px]">
                          <span className="truncate">{ts.name}</span>
                          {ts.isDefault ? (
                            <span className="shrink-0 rounded-[4px] bg-[var(--accent-bg)] px-1.5 text-[11px] font-medium leading-[18px] text-[var(--accent)]">
                              Default
                            </span>
                          ) : null}
                        </span>
                        <span className="block truncate text-[12px] text-[var(--text-secondary)]">
                          {ts.pageCount} {ts.pageCount === 1 ? "page" : "pages"}, updated{" "}
                          {relativeTime(ts.updatedAt)}
                        </span>
                      </span>
                    </button>
                    <span className="hidden w-[120px] md:block">
                      {ts.owners.length ? (
                        <AvatarStack
                          users={ts.owners.map((o) => ({
                            id: o.id,
                            name: o.name,
                            avatarUrl: o.avatarUrl,
                          }))}
                          size={20}
                          max={4}
                        />
                      ) : (
                        <span className="text-[13px] text-[var(--text-secondary)]">None</span>
                      )}
                    </span>
                    <span className="hidden w-[70px] text-right text-[13px] tabular-nums text-[var(--text-secondary)] sm:block">
                      {ts.memberCount}
                    </span>
                    <span className="w-[80px] text-[13px] text-[var(--text-secondary)]">
                      {ACCESS_OPTIONS.find((a) => a.value === ts.access)?.label ?? ts.access}
                    </span>
                    <Menu>
                      <MenuTrigger asChild>
                        <button
                          type="button"
                          className={iconButtonClass}
                          aria-label={`Actions for ${ts.name}`}
                        >
                          <MoreHorizontal size={16} />
                        </button>
                      </MenuTrigger>
                      <MenuContent align="end">
                        <MenuEntries entries={entries(ts)} />
                      </MenuContent>
                    </Menu>
                  </div>
                </EntriesContextMenu>
                {open === ts.id ? (
                  <div className="easel-fade pb-4 pl-7">
                    {detail?.id === ts.id ? (
                      <TeamspaceEditor
                        ts={detail}
                        members={members}
                        canManage
                        onChange={(next) => {
                          setDetail(next);
                          setList((prev) =>
                            (prev ?? []).map((t) =>
                              t.id === ts.id
                                ? {
                                    ...t,
                                    name: next.name,
                                    icon: next.icon,
                                    access: next.access,
                                    defaultRole: next.defaultRole,
                                    memberCount: next.members?.length ?? t.memberCount,
                                    owners: (next.members ?? [])
                                      .filter((m: TeamspaceMember) => m.role === "owner")
                                      .map((m: TeamspaceMember) => ({
                                        id: m.user_id,
                                        name: m.global_name || m.username,
                                        avatarUrl: m.avatar_url,
                                      })),
                                  }
                                : t,
                            ),
                          );
                        }}
                      />
                    ) : (
                      <SettingsSkeleton />
                    )}
                    {ts.archived ? (
                      <div className="pt-3">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void setArchived(ts, false)}
                        >
                          <RotateCcw size={14} /> Restore teamspace
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ))}
          </SettingsTable>
        ) : (
          <SettingsEmpty>
            {showArchived ? "No archived teamspaces." : "This workspace has no teamspaces yet."}
          </SettingsEmpty>
        )}
      </SettingsSection>
    </>
  );
}
