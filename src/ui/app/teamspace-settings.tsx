"use client";

import { cn } from "@/lib/cn";
import { apiDelete, apiGet, apiPatch, apiPut } from "@/lib/fetcher";
import { rankPeople, readRecentPeople, rememberPickedPerson } from "@/lib/rank-people";
import {
  MAX_PINNED,
  type TeamspaceColor,
  type TeamspaceSettings,
  type TeamspaceSort,
} from "@/lib/teamspace-settings";
import { GRADIENTS, gradientCss } from "@/ui/gradients";
import { Check, LogOut, Search, UserMinus, UserPlus, Users } from "@/ui/icons";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Avatar } from "../avatar";
import { Button } from "../button";
import { useConfirm } from "../confirm";
import { Dialog, DialogContent } from "../dialog";
import { EmptyState } from "../empty-state";
import { Checkbox, Input, Select, Switch, Textarea } from "../inputs";
import { PageIcon } from "../page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { Skeleton } from "../skeleton";
import { useToast } from "../toast";
import { Tooltip } from "../tooltip";
import { useWorkspace } from "./providers";
import {
  SettingsEmpty,
  SettingsRow,
  SettingsSearch,
  SettingsSection,
  SettingsSkeleton,
  rowDangerActionClass,
} from "./settings/primitives";
import { updateSidebarPrefs } from "./sidebar-prefs";
import {
  AccessPicker,
  ColorSwatches,
  ROLE_OPTIONS,
  type TeamspaceAccess,
  TeamspaceIconButton,
  roleName,
} from "./teamspace-fields";
import { TeamspaceTile, teamspaceColorVars } from "./teamspace-tile";

export type TeamspaceSettingsTab = "general" | "members" | "permissions" | "sidebar";

const TABS: { id: TeamspaceSettingsTab; label: string }[] = [
  { id: "general", label: "General" },
  { id: "members", label: "Members" },
  { id: "permissions", label: "Permissions" },
  { id: "sidebar", label: "Sidebar" },
];

type Member = {
  user_id: string;
  role: string;
  username: string;
  global_name: string | null;
  avatar_url: string | null;
  workspace_role: string;
};

type Detail = {
  teamspace: {
    id: string;
    name: string;
    icon: string | null;
    description: string | null;
    access: TeamspaceAccess;
    defaultRole: "editor" | "commenter" | "viewer";
    archived: boolean;
    settings: TeamspaceSettings;
  };
  myRole: string | null;
  workspaceRole: string;
  canManage: boolean;
  canInvite: boolean;
  members: Member[];
};

type PageOption = { id: string; title: string; icon: unknown; kind: string };

const memberName = (m: Member) => m.global_name || m.username;

const JOIN_AS: Record<string, string> = {
  editor: "editors",
  commenter: "commenters",
  viewer: "viewers",
};

export function TeamspaceSettingsDialog({
  teamspaceId,
  initialTab = "general",
  pages,
  open,
  onOpenChange,
  onChanged,
}: {
  teamspaceId: string;
  initialTab?: TeamspaceSettingsTab;
  pages: PageOption[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void | Promise<void>;
}) {
  const { toast } = useToast();
  const [tab, setTab] = useState<TeamspaceSettingsTab>(initialTab);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [failed, setFailed] = useState(false);

  const load = async () => {
    try {
      setDetail(await apiGet<Detail>(`/api/teamspaces/${teamspaceId}`));
    } catch {
      setFailed(true);
    }
  };

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      void load();
    }
  }, [open, teamspaceId, initialTab]);

  const patch = async (body: Record<string, unknown>, done?: string) => {
    if (!detail) return;
    const previous = detail;
    setDetail((d) =>
      d
        ? {
            ...d,
            teamspace: {
              ...d.teamspace,
              ...body,
              settings: { ...d.teamspace.settings, ...((body.settings as object) ?? {}) },
            },
          }
        : d,
    );
    try {
      const res = await apiPatch<{ teamspace: Detail["teamspace"] }>(
        `/api/teamspaces/${teamspaceId}`,
        body,
      );
      setDetail((d) => (d ? { ...d, teamspace: res.teamspace } : d));
      if (done) toast(done);
      await onChanged();
    } catch (e) {
      setDetail(previous);
      toast((e as Error).message || "Couldn't save the change", { tone: "error" });
    }
  };

  const ts = detail?.teamspace;
  const editable = !!detail?.canManage;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        maxWidth={760}
        fullScreenOnMobile
        aria-describedby={undefined}
        className="flex flex-col sm:h-[min(640px,85vh)]"
      >
        <div className="shrink-0 px-5 pt-5 sm:px-6">
          <div className="flex items-center gap-3 pr-10">
            {ts ? (
              <TeamspaceTile name={ts.name} icon={ts.icon} color={ts.settings.color} size={28} />
            ) : (
              <Skeleton className="h-7 w-7" />
            )}
            <div className="min-w-0">
              <DialogPrimitive.Title className="truncate text-[16px] font-semibold leading-6">
                {ts?.name ?? "Teamspace"}
              </DialogPrimitive.Title>
              <div className="text-[12px] leading-4 text-[var(--text-secondary)]">
                Teamspace settings
              </div>
            </div>
          </div>
          <div
            role="tablist"
            aria-label="Teamspace settings"
            className="easel-scroll -mx-1 mt-4 flex gap-1 overflow-x-auto border-b border-[var(--border)]"
          >
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={cn(
                  "easel-hover relative -mb-px flex h-8 shrink-0 items-center rounded-t-[8px] px-2 text-[14px] outline-none focus-visible:shadow-[var(--shadow-focus)]",
                  tab === t.id
                    ? "font-medium text-[var(--text-primary)] shadow-[inset_0_-2px_0_var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                )}
              >
                {t.label}
                {t.id === "members" && detail ? (
                  <span className="ml-1.5 text-[12px] font-normal tabular-nums text-[var(--text-tertiary)]">
                    {detail.members.length}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </div>
        <div className="easel-scroll easel-touch-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-6 sm:px-6">
          {!detail || !ts ? (
            failed ? (
              <EmptyState
                compact
                title="This teamspace could not be loaded"
                description="It may have been archived, or you may have lost access to it."
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setFailed(false);
                      void load();
                    }}
                  >
                    Try again
                  </Button>
                }
              />
            ) : (
              <div className="pt-6">
                <SettingsSkeleton rows={4} />
              </div>
            )
          ) : tab === "general" ? (
            <GeneralTab
              detail={detail}
              editable={editable}
              patch={patch}
              onLeft={() => onOpenChange(false)}
              onChanged={onChanged}
            />
          ) : tab === "members" ? (
            <MembersTab detail={detail} reload={load} onChanged={onChanged} />
          ) : tab === "permissions" ? (
            <PermissionsTab detail={detail} editable={editable} patch={patch} />
          ) : (
            <SidebarTab detail={detail} editable={editable} pages={pages} patch={patch} />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

type Patch = (body: Record<string, unknown>, done?: string) => Promise<void>;

function GeneralTab({
  detail,
  editable,
  patch,
  onLeft,
  onChanged,
}: {
  detail: Detail;
  editable: boolean;
  patch: Patch;
  onLeft: () => void;
  onChanged: () => void | Promise<void>;
}) {
  const ts = detail.teamspace;
  const { user, workspace } = useWorkspace();
  const { toast } = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);
  const [name, setName] = useState(ts.name);
  const [description, setDescription] = useState(ts.description ?? "");
  const settings = (next: Partial<TeamspaceSettings>) => patch({ settings: next });

  const leave = async () => {
    const ok = await confirm({
      title: `Leave “${ts.name}”?`,
      description:
        ts.access === "open"
          ? "It leaves your sidebar. You can join again whenever you like."
          : "It leaves your sidebar. Someone has to add you again before you can come back.",
      confirmLabel: "Leave teamspace",
    });
    if (!ok) return;
    setLeaving(true);
    try {
      await apiDelete(`/api/teamspaces/${ts.id}/members/${user.id}`);
      toast(`You left ${ts.name}`);
      onLeft();
      await onChanged();
    } catch (e) {
      toast((e as Error).message || "Could not leave the teamspace", { tone: "error" });
    } finally {
      setLeaving(false);
    }
  };

  const archive = async () => {
    const ok = await confirm({
      title: `Archive “${ts.name}”?`,
      description:
        "It leaves everyone’s sidebar. Its pages are kept, and workspace admins can restore it from Browse teamspaces.",
      confirmLabel: "Archive teamspace",
    });
    if (!ok) return;
    await patch({ archived: true }, `${ts.name} archived`);
    onLeft();
    router.push(`/w/${encodeURIComponent(workspace.slug)}`);
  };

  return (
    <>
      <SettingsSection title="Details">
        <SettingsRow
          label="Icon and name"
          htmlFor="ts-settings-name"
          control={
            <div className="flex w-[min(300px,60vw)] items-center gap-1">
              <TeamspaceIconButton
                name={ts.name}
                icon={ts.icon}
                color={ts.settings.color}
                size={24}
                disabled={!editable}
                onChange={(icon) => void patch({ icon })}
              />
              <Input
                id="ts-settings-name"
                value={name}
                disabled={!editable}
                maxLength={120}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => {
                  const next = name.trim();
                  if (next && next !== ts.name) void patch({ name: next });
                  else setName(ts.name);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
              />
            </div>
          }
        />
        <SettingsRow
          stack
          label="Description"
          description="Shown on the teamspace home and in Browse teamspaces."
          htmlFor="ts-settings-desc"
          control={
            <Textarea
              id="ts-settings-desc"
              rows={2}
              value={description}
              disabled={!editable}
              maxLength={2000}
              placeholder="What is this teamspace for?"
              onChange={(e) => setDescription(e.target.value)}
              onBlur={() => {
                if (description.trim() !== (ts.description ?? ""))
                  void patch({ description: description.trim() || null });
              }}
            />
          }
        />
      </SettingsSection>
      <SettingsSection title="Appearance">
        <SettingsRow
          stack
          label="Accent colour"
          description="Tints the teamspace icon and its home."
          control={
            <ColorSwatches
              value={ts.settings.color}
              disabled={!editable}
              onChange={(color) => void settings({ color })}
            />
          }
        />
        <SettingsRow
          stack
          label="Banner"
          description="A banner across the top of the teamspace home."
          control={
            <BannerPicker
              value={ts.settings.cover}
              color={ts.settings.color}
              disabled={!editable}
              onChange={(cover) => void settings({ cover })}
            />
          }
        />
      </SettingsSection>
      <SettingsSection title="Leave or archive">
        {detail.myRole ? (
          <SettingsRow
            label="Leave teamspace"
            description="It disappears from your sidebar. You can join again if it is open."
            control={
              <Button size="sm" variant="outline" loading={leaving} onClick={() => void leave()}>
                {leaving ? null : <LogOut size={14} />} Leave teamspace
              </Button>
            }
          />
        ) : null}
        {editable ? (
          <SettingsRow
            label="Archive teamspace"
            description="Hides it for everyone. Pages are kept and workspace admins can restore it."
            control={
              <Button size="sm" variant="danger" onClick={() => void archive()}>
                Archive teamspace
              </Button>
            }
          />
        ) : null}
        {!detail.myRole && !editable ? (
          <p className="py-2.5 text-[13px] text-[var(--text-secondary)]">
            You are not a member of this teamspace, so there is nothing to leave.
          </p>
        ) : null}
      </SettingsSection>
    </>
  );
}

function BannerPicker({
  value,
  color,
  onChange,
  disabled,
}: {
  value: string | null;
  color: TeamspaceColor | null;
  onChange: (value: string | null) => void;
  disabled?: boolean;
}) {
  const option = (id: string | null, label: string, background: string) => (
    <Tooltip key={label} label={label}>
      <button
        type="button"
        disabled={disabled}
        aria-label={label}
        aria-pressed={value === id}
        onClick={() => onChange(id)}
        className={cn(
          "easel-hover h-9 w-14 rounded-[8px] outline-none focus-visible:shadow-[var(--shadow-focus)] disabled:pointer-events-none disabled:opacity-50",
          value === id
            ? "shadow-[0_0_0_2px_var(--bg-primary),0_0_0_4px_var(--accent)]"
            : "shadow-[inset_0_0_0_1px_var(--border)] hover:shadow-[0_0_0_2px_var(--bg-primary),0_0_0_4px_var(--border-strong)]",
        )}
        style={{ background, ...teamspaceColorVars(color) }}
      />
    </Tooltip>
  );
  return (
    <div className="flex flex-wrap gap-2">
      {option(null, "No banner", "var(--bg-secondary)")}
      {option("accent", "Accent colour", "var(--ts-bg, var(--bg-active))")}
      {GRADIENTS.map((g) => option(g.id, g.name, gradientCss(g.id)))}
    </div>
  );
}

function MembersTab({
  detail,
  reload,
  onChanged,
}: {
  detail: Detail;
  reload: () => Promise<void>;
  onChanged: () => void | Promise<void>;
}) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const { user } = useWorkspace();
  const ts = detail.teamspace;
  const [filter, setFilter] = useState("");
  const owners = detail.members.filter((m) => m.role === "owner").length;

  const run = async (work: () => Promise<unknown>, done?: string) => {
    try {
      await work();
      if (done) toast(done);
      await reload();
      await onChanged();
    } catch (e) {
      toast((e as Error).message || "Could not update members", { tone: "error" });
    }
  };

  const remove = async (m: Member, self: boolean) => {
    const ok = await confirm({
      title: self ? `Leave “${ts.name}”?` : `Remove “${memberName(m)}” from “${ts.name}”?`,
      description: self
        ? "It leaves your sidebar, and you lose the access it gave you."
        : "They lose the access this teamspace gave them.",
      confirmLabel: self ? "Leave teamspace" : "Remove member",
    });
    if (!ok) return;
    await run(
      () => apiDelete(`/api/teamspaces/${ts.id}/members/${m.user_id}`),
      self ? `You left ${ts.name}` : `${memberName(m)} removed`,
    );
  };

  const shown = detail.members.filter((m) => {
    const q = filter.trim().toLowerCase();
    return !q || memberName(m).toLowerCase().includes(q) || m.username.toLowerCase().includes(q);
  });

  return (
    <SettingsSection
      title="Members"
      description={
        detail.canManage
          ? "People in this teamspace and what they can do."
          : detail.canInvite
            ? "Members of this teamspace can add people."
            : "Only teamspace owners can add or remove people."
      }
      actions={
        detail.canInvite ? (
          <AddMembers
            existing={new Set(detail.members.map((m) => m.user_id))}
            defaultRole={ts.defaultRole}
            onAdd={(id, name) =>
              run(
                () => apiPut(`/api/teamspaces/${ts.id}/members/${id}`, { role: ts.defaultRole }),
                `${name} added`,
              )
            }
          />
        ) : null
      }
    >
      {detail.members.length > 6 ? (
        <div className="py-2">
          <SettingsSearch
            value={filter}
            onChange={setFilter}
            placeholder="Search members"
            className="w-full sm:w-[240px]"
          />
        </div>
      ) : null}
      <ul className="flex flex-col">
        {shown.map((m) => {
          const self = m.user_id === user.id;
          const lastOwner = m.role === "owner" && owners <= 1;
          return (
            <li
              key={m.user_id}
              className="group flex min-h-[48px] items-center gap-2.5 border-b border-[var(--border)] py-1.5 last:border-b-0"
            >
              <Avatar name={memberName(m)} src={m.avatar_url} userId={m.user_id} size={28} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-medium">
                  {memberName(m)}
                  {self ? (
                    <span className="ml-1.5 text-[12px] font-normal text-[var(--text-tertiary)]">
                      You
                    </span>
                  ) : null}
                </div>
                <div className="truncate text-[12px] text-[var(--text-secondary)]">
                  @{m.username}
                </div>
              </div>
              {detail.canManage ? (
                <Select
                  value={m.role}
                  disabled={lastOwner}
                  onValueChange={(role) =>
                    void run(() =>
                      apiPut(`/api/teamspaces/${ts.id}/members/${m.user_id}`, { role }),
                    )
                  }
                  options={ROLE_OPTIONS}
                />
              ) : (
                <span className="px-2 text-[14px] text-[var(--text-secondary)]">
                  {roleName(m.role)}
                </span>
              )}
              {detail.canManage || self ? (
                <Tooltip label={self ? "Leave teamspace" : "Remove from teamspace"}>
                  <button
                    type="button"
                    aria-label={self ? "Leave teamspace" : `Remove ${memberName(m)}`}
                    disabled={lastOwner && detail.members.length > 1}
                    onClick={() => void remove(m, self)}
                    className={rowDangerActionClass}
                  >
                    {self ? <LogOut size={15} /> : <UserMinus size={15} />}
                  </button>
                </Tooltip>
              ) : null}
            </li>
          );
        })}
      </ul>
      {!detail.members.length ? (
        <SettingsEmpty
          icon={<Users size={16} />}
          description={detail.canInvite ? "Add people to give them access." : undefined}
        >
          No members yet
        </SettingsEmpty>
      ) : !shown.length ? (
        <SettingsEmpty icon={<Search size={16} />}>
          No members match “{filter.trim()}”
        </SettingsEmpty>
      ) : null}
    </SettingsSection>
  );
}

type WorkspaceUser = {
  id: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  guest: boolean;
  status?: string;
};

function AddMembers({
  existing,
  defaultRole,
  onAdd,
}: {
  existing: Set<string>;
  defaultRole: string;
  onAdd: (id: string, name: string) => Promise<void>;
}) {
  const { workspace, user } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [users, setUsers] = useState<WorkspaceUser[] | null>(null);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Arrow keys walk from the search field down the people you can add and back up again; Tab
  // and Enter on a focused person work as before.
  const moveFocus = (from: "search" | HTMLElement, step: 1 | -1) => {
    const people = [
      ...(listRef.current?.querySelectorAll<HTMLButtonElement>("button:enabled") ?? []),
    ];
    const at = from === "search" ? -1 : people.indexOf(from as HTMLButtonElement);
    const next = at + step;
    if (next < 0) searchRef.current?.focus();
    else people[Math.min(next, people.length - 1)]?.focus();
  };

  useEffect(() => {
    if (open) setRecent(readRecentPeople(workspace.id));
  }, [open, workspace.id]);

  useEffect(() => {
    if (!open || users) return;
    apiGet<{ users: WorkspaceUser[] }>("/api/members")
      .then((r) => setUsers(r.users))
      .catch(() => setUsers([]));
  }, [open, users]);

  // Best match and your recent picks first, people already here after everyone you could add.
  const candidates = useMemo(() => {
    const ranked = rankPeople(
      (users ?? []).filter((u) => !u.guest && (u.status ?? "active") === "active"),
      query,
      { me: user.id, recent },
    );
    return [
      ...ranked.filter((u) => !existing.has(u.id)),
      ...ranked.filter((u) => existing.has(u.id)),
    ];
  }, [users, query, user.id, recent, existing]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="primary">
          <UserPlus size={14} /> Add members
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(320px,calc(100vw-24px))] p-1">
        <div className="p-1">
          <Input
            ref={searchRef}
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowDown") return;
              e.preventDefault();
              moveFocus("search", 1);
            }}
            placeholder="Search people"
            aria-label="Search people"
          />
        </div>
        <div className="px-2 pb-1 pt-1.5 text-[12px] font-medium text-[var(--text-tertiary)]">
          New members join as {JOIN_AS[defaultRole] ?? "editors"}
        </div>
        <div
          ref={listRef}
          className="easel-scroll max-h-[280px] overflow-y-auto overscroll-contain"
          onKeyDown={(e) => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            e.preventDefault();
            moveFocus(e.target as HTMLElement, e.key === "ArrowDown" ? 1 : -1);
          }}
        >
          {users === null ? (
            <div className="flex flex-col gap-1 p-1">
              <Skeleton className="h-[30px] w-full" />
              <Skeleton className="h-[30px] w-full" />
            </div>
          ) : candidates.length ? (
            candidates.map((u) => {
              const member = existing.has(u.id);
              return (
                <button
                  key={u.id}
                  type="button"
                  disabled={member || adding === u.id}
                  onClick={async () => {
                    setAdding(u.id);
                    rememberPickedPerson(workspace.id, u.id);
                    await onAdd(u.id, u.name);
                    setAdding(null);
                  }}
                  className="easel-hover flex min-h-[30px] w-full items-center gap-2 rounded-[8px] px-2 text-left text-[14px] outline-none hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] disabled:cursor-default disabled:hover:bg-transparent"
                >
                  <Avatar name={u.name} src={u.avatarUrl} userId={u.id} size={20} />
                  <span
                    className={cn(
                      "min-w-0 flex-1 truncate",
                      member && "text-[var(--text-secondary)]",
                    )}
                  >
                    {u.name}
                  </span>
                  {member ? (
                    <span className="flex shrink-0 items-center gap-1 text-[12px] text-[var(--text-secondary)]">
                      <Check size={14} /> Member
                    </span>
                  ) : (
                    <span className="max-w-[45%] shrink-0 truncate text-[12px] text-[var(--text-secondary)]">
                      @{u.username}
                    </span>
                  )}
                </button>
              );
            })
          ) : (
            <div className="px-2 py-4 text-center text-[13px] text-[var(--text-secondary)]">
              {query.trim() ? `No one matches “${query.trim()}”` : "No one to add"}
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function PermissionsTab({
  detail,
  editable,
  patch,
}: {
  detail: Detail;
  editable: boolean;
  patch: Patch;
}) {
  const ts = detail.teamspace;
  const admin = detail.workspaceRole === "owner" || detail.workspaceRole === "admin";
  return (
    <>
      <SettingsSection title="Access" description="Who can find this teamspace and its pages.">
        <div className="py-2">
          <AccessPicker
            value={ts.access}
            disabled={!editable}
            onChange={(access) => void patch({ access })}
          />
        </div>
      </SettingsSection>
      <SettingsSection title="Roles">
        <SettingsRow
          label="Default role"
          description={
            ts.access === "open"
              ? "What workspace members can do here, and the role people get when they join."
              : "The role people get when they are added or join."
          }
          control={
            <Select
              value={ts.defaultRole}
              disabled={!editable}
              onValueChange={(defaultRole) => void patch({ defaultRole })}
              options={ROLE_OPTIONS.filter((r) => r.value !== "owner")}
            />
          }
        />
        <SettingsRow
          label="Who can add members"
          description="Owners can always add people, change roles and remove members."
          control={
            <Select
              value={ts.settings.invite}
              disabled={!editable}
              onValueChange={(invite) => void patch({ settings: { invite } })}
              options={[
                { value: "owners", label: "Owners only" },
                { value: "members", label: "Owners and editors" },
              ]}
            />
          }
        />
        {admin ? (
          <SettingsRow
            label="Discord roles"
            description="Grant this teamspace to people with a Discord role. Synced on sign in."
            control={
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent("easel:open-settings", { detail: "teamspaces" }),
                  )
                }
              >
                Open settings
              </Button>
            }
          />
        ) : null}
      </SettingsSection>
    </>
  );
}

function SidebarTab({
  detail,
  editable,
  pages,
  patch,
}: {
  detail: Detail;
  editable: boolean;
  pages: PageOption[];
  patch: Patch;
}) {
  const ts = detail.teamspace;
  const s = ts.settings;
  const { toast } = useToast();
  const settings = (next: Partial<TeamspaceSettings>) => patch({ settings: next });
  const pinned = new Set(s.pinnedPageIds);
  const togglePin = (id: string, on: boolean) => {
    const next = on ? [...s.pinnedPageIds, id] : s.pinnedPageIds.filter((p) => p !== id);
    void settings({ pinnedPageIds: next.slice(0, MAX_PINNED) });
  };

  return (
    <>
      <SettingsSection
        title="In the sidebar"
        description="How this teamspace appears for everyone. These are shared settings."
      >
        <SettingsRow
          label="Opens to"
          description="Where clicking the teamspace’s name takes people."
          control={
            <Select
              value={s.landingPageId ?? "home"}
              disabled={!editable}
              onValueChange={(v) => void settings({ landingPageId: v === "home" ? null : v })}
              options={[
                { value: "home", label: "Teamspace home" },
                ...pages.map((p) => ({ value: p.id, label: p.title || "Untitled" })),
              ]}
              className="max-w-[220px]"
            />
          }
        />
        <SettingsRow
          label="Sort pages"
          control={
            <Select
              value={s.sort}
              disabled={!editable}
              onValueChange={(sort) => void settings({ sort: sort as TeamspaceSort })}
              options={[
                { value: "manual", label: "Manual" },
                { value: "alphabetical", label: "Alphabetical" },
                { value: "edited", label: "Last edited" },
              ]}
            />
          }
        />
        <SettingsRow
          label="Show nested pages"
          description="Off keeps the sidebar to top-level pages only."
          htmlFor="ts-show-nested"
          control={
            <Switch
              id="ts-show-nested"
              checked={s.showNested}
              disabled={!editable}
              onCheckedChange={(showNested) => void settings({ showNested })}
            />
          }
        />
      </SettingsSection>
      <SettingsSection
        title="Pinned pages"
        description="Pinned pages lead the list in the sidebar and on the teamspace home."
      >
        {pages.length ? (
          <ul className="flex flex-col py-1">
            {pages.map((p) => (
              <li key={p.id}>
                <label className="easel-hover -mx-1 flex min-h-[30px] cursor-pointer items-center gap-2 rounded-[8px] px-1 hover:bg-[var(--bg-hover)] has-[:disabled]:cursor-default">
                  <Checkbox
                    checked={pinned.has(p.id)}
                    disabled={!editable || (!pinned.has(p.id) && pinned.size >= MAX_PINNED)}
                    onCheckedChange={(on) => togglePin(p.id, on)}
                  />
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-tertiary)]">
                    <PageIcon icon={p.icon as any} size={15} kind={p.kind as "page" | "database"} />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[14px]">
                    {p.title || "Untitled"}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <SettingsEmpty description="Pages at the top of this teamspace show up here, ready to pin.">
            No pages to pin yet
          </SettingsEmpty>
        )}
      </SettingsSection>
      <SettingsSection title="Just for you">
        <SettingsRow
          label="Hide from my sidebar"
          description="You stay a member. Bring it back from Browse teamspaces."
          control={
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                updateSidebarPrefs((prev) => ({
                  hiddenTeamspaces: prev.hiddenTeamspaces.includes(ts.id)
                    ? prev.hiddenTeamspaces
                    : [...prev.hiddenTeamspaces, ts.id],
                }));
                toast(`${ts.name} is hidden from your sidebar`);
              }}
            >
              Hide teamspace
            </Button>
          }
        />
      </SettingsSection>
    </>
  );
}
