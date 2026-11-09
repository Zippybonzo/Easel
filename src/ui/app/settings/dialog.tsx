"use client";

import { cn } from "@/lib/cn";
import { apiGet } from "@/lib/fetcher";
import { useIsMobile } from "@/lib/use-media-query";
import {
  Bell,
  ChevronLeft,
  Clock,
  Download,
  HardDrive,
  LayoutGrid,
  Search,
  Settings,
  ShieldCheck,
  User,
  UserPlus,
  Users,
  X,
} from "@/ui/icons";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useEffect, useMemo, useState } from "react";
import { ErrorBoundary } from "../../error-boundary";
import { useWorkspace } from "../providers";
import { AccountSettings } from "./account";
import { GuestsSettings } from "./guests";
import { ImportSettings } from "./import";
import { JobsSettings } from "./jobs";
import { MembersSettings } from "./members";
import { NotificationSettings } from "./notifications";
import { SecuritySettings } from "./security";
import { StorageSettings } from "./storage";
import { TeamspaceSettings } from "./teamspaces";
import { WorkspaceSettingsForm } from "./workspace";

type TabId =
  | "account"
  | "notifications"
  | "workspace"
  | "members"
  | "guests"
  | "security"
  | "teamspaces"
  | "import"
  | "storage"
  | "jobs";

const TABS: {
  id: TabId;
  label: string;
  group: string;
  icon: React.ReactNode;
  description: string;
}[] = [
  {
    id: "account",
    label: "My account",
    group: "Account",
    icon: <User size={15} />,
    description: "Manage your profile, appearance and sessions.",
  },
  {
    id: "notifications",
    label: "Notifications",
    group: "Account",
    icon: <Bell size={15} />,
    description: "Choose how you want to be notified.",
  },
  {
    id: "workspace",
    label: "General",
    group: "Workspace",
    icon: <Settings size={15} />,
    description: "Manage your workspace name, access and defaults.",
  },
  {
    id: "members",
    label: "People",
    group: "Workspace",
    icon: <Users size={15} />,
    description: "Manage workspace members and roles.",
  },
  {
    id: "guests",
    label: "Guests",
    group: "Workspace",
    icon: <UserPlus size={15} />,
    description: "See who was invited to individual pages.",
  },
  {
    id: "security",
    label: "Security",
    group: "Workspace",
    icon: <ShieldCheck size={15} />,
    description: "Review when the platform inspected your workspace.",
  },
  {
    id: "teamspaces",
    label: "Teamspaces",
    group: "Workspace",
    icon: <LayoutGrid size={15} />,
    description: "Organize pages into teamspaces with their own members.",
  },
  {
    id: "import",
    label: "Import",
    group: "Workspace",
    icon: <Download size={15} />,
    description: "Bring pages in from Notion, Markdown, CSV or HTML.",
  },
  {
    id: "storage",
    label: "Storage",
    group: "Advanced",
    icon: <HardDrive size={15} />,
    description: "See usage and clean up unreferenced files.",
  },
  {
    id: "jobs",
    label: "Background jobs",
    group: "Advanced",
    icon: <Clock size={15} />,
    description: "Inspect async work like imports and exports.",
  },
];

export function SettingsDialog({
  open,
  onOpenChange,
  initialTab = "account",
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initialTab?: string;
}) {
  const { user, workspace } = useWorkspace();
  const tabs = useMemo(
    () =>
      user.role === "guest"
        ? TABS.filter((t) => t.group === "Account")
        : ["owner", "admin"].includes(user.role)
          ? TABS
          : TABS.filter((t) => t.id !== "guests" && t.id !== "security"),
    [user.role],
  );
  const [tab, setTab] = useState<TabId>(
    tabs.some((t) => t.id === initialTab) ? (initialTab as TabId) : "account",
  );
  const [query, setQuery] = useState("");
  const [data, setData] = useState<any>({});

  useEffect(() => {
    if (open && initialTab && tabs.some((t) => t.id === initialTab)) setTab(initialTab as TabId);
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      try {
        const [ws, ts, members, roleMappings, notifs, storage] = await Promise.all([
          apiGet("/api/workspace").catch(() => null),
          apiGet("/api/teamspaces").catch(() => null),
          apiGet("/api/members").catch(() => null),
          apiGet("/api/role-mappings").catch(() => null),
          apiGet("/api/notifications/prefs").catch(() => null),
          apiGet("/api/workspace?storage=1").catch(() => null),
        ]);
        if (!cancelled) setData({ ws, ts, members, roleMappings, notifs, storage });
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return tabs;
    return tabs.filter((t) => t.label.toLowerCase().includes(q));
  }, [query, tabs]);

  const groups = useMemo(() => {
    const out: { name: string; items: typeof TABS }[] = [];
    for (const t of filtered) {
      const g = out.find((x) => x.name === t.group);
      if (g) g.items.push(t);
      else out.push({ name: t.group, items: [t] });
    }
    return out;
  }, [filtered]);

  const active = tabs.find((t) => t.id === tab) ?? tabs[0]!;
  const isMobile = useIsMobile();
  // On a phone the two panes become a drill-down: the tab list, then the
  // selected pane with a back control.
  const [showNav, setShowNav] = useState(true);
  useEffect(() => {
    if (open) setShowNav(true);
  }, [open]);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="easel-overlay fixed inset-0 z-50 bg-[var(--bg-overlay)]" />
        <DialogPrimitive.Content
          className={cn(
            "z-50 flex overflow-hidden bg-[var(--bg-primary)]",
            isMobile
              ? "easel-drawer fixed inset-0"
              : "easel-modal fixed left-1/2 top-1/2 h-[82vh] w-[calc(100vw-48px)] max-w-[1000px] rounded-[14px]",
          )}
          style={
            isMobile
              ? {
                  paddingTop: "var(--safe-top)",
                  paddingBottom: "var(--safe-bottom)",
                  boxShadow: "var(--shadow-popover)",
                }
              : { translate: "-50% -50%", boxShadow: "var(--shadow-popover)" }
          }
        >
          <div
            className={cn(
              "flex shrink-0 flex-col border-[var(--border)] bg-[var(--bg-sidebar)]",
              isMobile ? (showNav ? "w-full" : "hidden") : "w-[240px] border-r",
            )}
          >
            <div className={cn("px-2.5 pt-2.5", isMobile && "pr-12")}>
              <div className="flex h-8 items-center gap-1.5 rounded-[8px] bg-[var(--bg-hover)] px-2">
                <Search size={13} className="shrink-0 text-[var(--text-tertiary)]" />
                <input
                  data-bare
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search settings"
                  aria-label="Search settings"
                  className="w-full bg-transparent text-[13px] outline-none placeholder:text-[var(--text-tertiary)]"
                />
              </div>
            </div>
            <div className="mt-1 flex items-center gap-2 px-3.5 py-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--bg-active)] text-[11px] font-medium">
                {user.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="truncate text-[13px] font-medium">{user.name}</span>
            </div>
            <div className="flex-1 overflow-y-auto easel-scroll px-2 pb-3">
              {groups.map((g) => (
                <div key={g.name} className="mb-2">
                  <div className="px-2 pb-1 pt-2 text-[11px] font-medium text-[var(--text-tertiary)]">
                    {g.name}
                  </div>
                  {g.items.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      aria-current={tab === t.id ? "page" : undefined}
                      onClick={() => {
                        setTab(t.id);
                        setShowNav(false);
                      }}
                      className={cn(
                        "easel-hover flex w-full items-center gap-2 rounded-[8px] px-2 text-[13px]",
                        isMobile ? "h-10" : "h-7",
                        tab === t.id
                          ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
                      )}
                    >
                      <span className="flex w-4 shrink-0 items-center justify-center text-[var(--text-secondary)]">
                        {t.icon}
                      </span>
                      <span className="flex-1 truncate text-left">{t.label}</span>
                    </button>
                  ))}
                </div>
              ))}
              {!filtered.length ? (
                <div className="px-2 py-4 text-[13px] text-[var(--text-tertiary)]">
                  No settings match “{query}”.
                </div>
              ) : null}
            </div>
          </div>

          <div
            className={cn(
              "easel-touch-scroll relative min-w-0 flex-1 overflow-y-auto easel-scroll px-5 py-6 sm:px-10 sm:py-8",
              isMobile && showNav && "hidden",
            )}
          >
            {isMobile && !showNav ? (
              <button
                type="button"
                onClick={() => setShowNav(true)}
                className="easel-hover mb-3 -ml-1 flex h-9 items-center gap-1 rounded-[8px] px-1 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                <ChevronLeft size={16} />
                All settings
              </button>
            ) : null}
            <DialogPrimitive.Title className="pr-10 text-[22px] font-semibold tracking-[-0.01em]">
              {active.label === "General" ? "Preferences" : active.label}
            </DialogPrimitive.Title>
            <DialogPrimitive.Description className="mb-6 mt-1 border-b border-[var(--border)] pb-4 text-[14px] text-[var(--text-secondary)]">
              {active.description}
            </DialogPrimitive.Description>
            <div key={active.id} className="easel-fade pb-10">
              <ErrorBoundary label={active.label} resetKey={active.id}>
                {active.id === "account" ? (
                  <AccountSettings
                    user={{
                      id: user.id,
                      name: user.name,
                      username: user.username,
                      avatarUrl: user.avatarUrl,
                      email: user.email,
                      role: user.role,
                    }}
                  />
                ) : null}
                {tab === "notifications" ? (
                  data.notifs ? (
                    <NotificationSettings prefs={data.notifs.prefs ?? data.notifs} />
                  ) : (
                    <SettingsSkeleton />
                  )
                ) : null}
                {tab === "workspace" ? (
                  data.ws?.workspace ? (
                    <WorkspaceSettingsForm
                      workspace={{
                        id: data.ws.workspace.id,
                        name: data.ws.workspace.name,
                        slug: data.ws.workspace.slug,
                        settings: data.ws.workspace.settingsJson ?? {},
                        iconFileId: data.ws.workspace.iconFileId ?? null,
                      }}
                      canManage={["owner", "admin"].includes(user.role)}
                    />
                  ) : (
                    <SettingsSkeleton />
                  )
                ) : null}
                {tab === "members" ? (
                  data.members ? (
                    <MembersSettings
                      members={(data.members.members ?? data.members.users ?? []).map((m: any) => ({
                        id: m.id,
                        name: m.global_name || m.name || m.username,
                        username: m.username ?? m.name,
                        avatarUrl: m.avatar_url ?? m.avatarUrl ?? null,
                        email: m.email ?? null,
                        role: m.role,
                        disabled: !!m.disabled,
                        lastSeenAt: m.last_seen_at ?? m.lastSeenAt ?? null,
                      }))}
                      mappings={data.roleMappings?.mappings ?? data.members.mappings ?? []}
                      guildRoles={data.roleMappings?.guildRoles ?? data.members.guildRoles ?? []}
                      canManage={["owner", "admin"].includes(user.role)}
                      isOwner={user.role === "owner"}
                      discordLinked={!!data.ws?.workspace?.discordGuildId}
                    />
                  ) : (
                    <SettingsSkeleton />
                  )
                ) : null}
                {tab === "guests" ? (
                  <GuestsSettings canManage={["owner", "admin"].includes(user.role)} />
                ) : null}
                {tab === "security" ? (
                  <SecuritySettings canManage={["owner", "admin"].includes(user.role)} />
                ) : null}
                {tab === "teamspaces" ? (
                  data.ts?.teamspaces ? (
                    <TeamspaceSettings
                      teamspaces={data.ts.teamspaces}
                      members={(data.members?.members ?? data.members?.users ?? []).map(
                        (m: any) => ({
                          id: m.id,
                          name: m.global_name || m.name || m.username,
                          avatarUrl: m.avatar_url ?? m.avatarUrl ?? null,
                        }),
                      )}
                      canManage={["owner", "admin"].includes(user.role)}
                    />
                  ) : (
                    <SettingsSkeleton />
                  )
                ) : null}
                {tab === "import" ? (
                  <ImportSettings
                    teamspaces={(data.ts?.teamspaces ?? []).map((t: any) => ({
                      id: t.id,
                      name: t.name,
                    }))}
                  />
                ) : null}
                {tab === "storage" ? (
                  data.storage?.storage ? (
                    <StorageSettings stats={data.storage.storage} />
                  ) : (
                    <SettingsSkeleton />
                  )
                ) : null}
                {tab === "jobs" ? <JobsSettings failures={[]} /> : null}
              </ErrorBoundary>
            </div>
          </div>
          <DialogPrimitive.Close
            className="easel-hover easel-tap-target absolute right-3 z-10 flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            style={{ top: isMobile ? "calc(var(--safe-top) + 12px)" : "12px" }}
            aria-label="Close settings"
          >
            <X size={16} />
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function SettingsSkeleton() {
  return (
    <div className="flex flex-col gap-3 pt-2">
      <div className="easel-skeleton h-[20px] w-full" />
      <div className="easel-skeleton h-[20px] w-[92%]" />
      <div className="easel-skeleton h-[20px] w-[70%]" />
    </div>
  );
}
