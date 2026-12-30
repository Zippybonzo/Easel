"use client";

import { useAi } from "@/ai/context";
import { cn } from "@/lib/cn";
import { apiGet } from "@/lib/fetcher";
import { useIsMobile } from "@/lib/use-media-query";
import { AiMark } from "@/ui/ai";
import { Avatar } from "@/ui/avatar";
import {
  AppWindow,
  Bell,
  ChevronLeft,
  ChevronRight,
  Clock,
  Code2,
  Download,
  Fingerprint,
  Flame,
  Globe,
  HardDrive,
  LayoutGrid,
  Network,
  Palette,
  PanelLeft,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Sticker,
  User,
  UserPlus,
  Users,
  X,
} from "@/ui/icons";
import { ProfileSettings } from "@/ui/profile/profile-editor";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  type ReactNode,
  isValidElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ErrorBoundary } from "../../error-boundary";
import { type CurrentUser, useWorkspace } from "../providers";
import { AccountSettings, PreferencesSettings } from "./account";
import { AiSettings } from "./ai";
import { ConnectionsSettings } from "./connections";
import { DesktopSettingsPane, hasDesktopSettings } from "./desktop";
import { DeveloperSettings } from "./developer";
import { EmojiSettings } from "./emoji";
import { GuestsSettings } from "./guests";
import { IdentitySettings } from "./identity";
import { ImportSettings } from "./import";
import { JobsSettings } from "./jobs";
import { MembersSettings } from "./members";
import { SettingsNavProvider } from "./nav-context";
import { NotificationSettings } from "./notifications";
import { PhoenixSettings, useDesktopPhoenix } from "./phoenix";
import { PlanPane } from "./plan";
import { SettingsPage, SettingsSkeleton } from "./primitives";
import { PublicPagesSettings } from "./public-pages";
import { SecuritySettings } from "./security";
import { SidebarSettings } from "./sidebar";
import { StickerSettings } from "./stickers";
import { StorageSettings } from "./storage";
import { TeamspaceSettings, TeamspacesAdmin } from "./teamspaces";
import { WorkspaceSettingsForm } from "./workspace";

type Role = CurrentUser["role"];
type Group = "Account" | "Workspace" | "Features" | "Admin";

export type TabId =
  | "account"
  | "profile"
  | "preferences"
  | "notifications"
  | "sidebar"
  | "desktop"
  | "phoenix"
  | "workspace"
  | "plan"
  | "members"
  | "guests"
  | "teamspaces"
  | "import"
  | "storage"
  | "connections"
  | "public-pages"
  | "emoji"
  | "stickers"
  | "developer"
  | "security"
  | "ai"
  | "identity"
  | "jobs";

type Tab = {
  id: TabId;
  label: string;
  title?: string;
  group: Group;
  icon: ReactNode;
  description: string;
  keywords: string[];
  roles?: Role[];
  /** Only inside Easel Desktop (the app's own settings; see desktop.tsx). */
  desktopOnly?: boolean;
  /** Only where that app has an Easel Phoenix to switch to (see phoenix.tsx). */
  phoenixOnly?: boolean;
};

const ADMINS: Role[] = ["owner", "admin"];
const PEOPLE: Role[] = ["owner", "admin", "member"];

const TABS: Tab[] = [
  {
    id: "account",
    label: "My account",
    group: "Account",
    icon: <User size={16} />,
    description: "Your profile, sign-in and session.",
    keywords: ["profile", "name", "avatar", "password", "log out", "sign out", "leave workspace"],
  },
  {
    id: "profile",
    label: "Profile",
    group: "Account",
    icon: <Palette size={16} />,
    description: "Your status, banner, picture and colours, as others see them.",
    keywords: [
      "status",
      "banner",
      "avatar",
      "picture",
      "bio",
      "pronouns",
      "colours",
      "colors",
      "theme",
      "animated",
      "gif",
    ],
  },
  {
    id: "preferences",
    label: "Preferences",
    group: "Account",
    icon: <SlidersHorizontal size={16} />,
    description: "How Easel looks for you.",
    keywords: ["theme", "appearance", "dark mode", "light", "amoled"],
  },
  {
    id: "notifications",
    label: "Notifications",
    group: "Account",
    icon: <Bell size={16} />,
    description: "Choose what reaches you, in Easel and on Discord.",
    keywords: ["mentions", "replies", "discord", "direct messages", "digest", "reminders"],
  },
  {
    id: "sidebar",
    label: "Sidebar",
    group: "Account",
    icon: <PanelLeft size={16} />,
    description: "Choose what shows in your sidebar.",
    keywords: ["sections", "favorites", "shortcuts", "navigation"],
  },
  {
    id: "desktop",
    label: "Desktop",
    group: "Account",
    icon: <AppWindow size={16} />,
    description: "How the Easel app behaves on this computer, and the accounts signed in to it.",
    keywords: [
      "app",
      "accounts",
      "switch account",
      "multiple accounts",
      "sign in",
      "startup",
      "launch at login",
      "tray",
      "background",
      "badge",
      "notifications",
      "zoom",
      "spotlight",
      "updates",
    ],
    desktopOnly: true,
  },
  {
    id: "phoenix",
    label: "Phoenix",
    title: "Easel Phoenix",
    group: "Account",
    icon: <Flame size={16} />,
    description: "Switch to Easel’s native app.",
    keywords: ["native", "switch", "faster", "memory", "beta", "rust"],
    desktopOnly: true,
    phoenixOnly: true,
  },
  {
    id: "workspace",
    label: "General",
    title: "Workspace settings",
    group: "Workspace",
    icon: <Settings size={16} />,
    description: "Name, icon and defaults for everyone in this workspace.",
    keywords: [
      "workspace name",
      "icon",
      "version history",
      "week starts",
      "analytics",
      "anonymous forms",
      "limits",
      "export",
    ],
    roles: PEOPLE,
  },
  {
    id: "plan",
    label: "Plan",
    group: "Workspace",
    icon: <Sparkles size={16} />,
    description: "What this workspace is on, how much it has used, and how to ask for more.",
    keywords: ["billing", "upgrade", "limits", "pricing", "seats", "free", "business"],
    roles: ADMINS,
  },
  {
    id: "members",
    label: "People",
    group: "Workspace",
    icon: <Users size={16} />,
    description: "Members of this workspace and how they join.",
    keywords: ["members", "roles", "invite link", "seats", "remove member", "admin"],
    roles: PEOPLE,
  },
  {
    id: "guests",
    label: "Guests",
    group: "Workspace",
    icon: <UserPlus size={16} />,
    description: "People invited to individual pages.",
    keywords: ["guest seats", "remove guest"],
    roles: ADMINS,
  },
  {
    id: "teamspaces",
    label: "Teamspaces",
    group: "Workspace",
    icon: <LayoutGrid size={16} />,
    description: "Teamspaces you belong to and who is in them.",
    keywords: ["teamspace members", "access"],
    roles: ["member"],
  },
  {
    id: "import",
    label: "Import",
    group: "Workspace",
    icon: <Download size={16} />,
    description: "Bring pages in from Notion, Markdown, CSV or HTML.",
    keywords: ["notion", "markdown", "csv", "html", "zip"],
    roles: PEOPLE,
  },
  {
    id: "storage",
    label: "Storage",
    group: "Workspace",
    icon: <HardDrive size={16} />,
    description: "Files uploaded to this workspace.",
    keywords: ["files", "usage", "largest files", "unreferenced", "clean up"],
    roles: ADMINS,
  },
  {
    id: "connections",
    label: "Connections",
    group: "Features",
    icon: <Network size={16} />,
    description: "Webhooks, Grafana, Discord and calendar feeds connected to Easel.",
    keywords: [
      "webhooks",
      "integrations",
      "grafana",
      "prometheus",
      "metrics",
      "discord channel",
      "calendar",
      "ical",
      "feed",
    ],
    roles: PEOPLE,
  },
  {
    id: "public-pages",
    label: "Public pages",
    group: "Features",
    icon: <Globe size={16} />,
    description: "Pages published to the web from this workspace.",
    keywords: ["publish", "published", "web", "search engines", "unpublish", "site"],
    roles: ADMINS,
  },
  {
    id: "emoji",
    label: "Emoji",
    group: "Features",
    icon: <Smile size={16} />,
    description: "Custom emoji everyone in the workspace can use.",
    keywords: ["custom emoji", "upload", "icons"],
    roles: PEOPLE,
  },
  {
    id: "stickers",
    label: "Stickers",
    group: "Features",
    icon: <Sticker size={16} />,
    description: "Pictures everyone in the workspace can send in chat.",
    keywords: ["sticker", "chat", "upload", "images"],
    roles: PEOPLE,
  },
  {
    id: "developer",
    label: "Developer",
    group: "Features",
    icon: <Code2 size={16} />,
    description: "Build on Easel with the API and webhooks.",
    keywords: ["api", "tokens", "personal access token", "bearer", "rest"],
    roles: PEOPLE,
  },
  {
    id: "teamspaces",
    label: "Teamspaces",
    group: "Admin",
    icon: <LayoutGrid size={16} />,
    description: "Every teamspace in the workspace, and who can create them.",
    keywords: ["default teamspaces", "archive", "create teamspaces", "owners"],
    roles: ADMINS,
  },
  {
    id: "security",
    label: "Security",
    group: "Admin",
    icon: <ShieldCheck size={16} />,
    description: "Control sharing, guests and exports, and see platform access.",
    keywords: ["disable publishing", "guest invites", "export", "audit", "inspection"],
    roles: ADMINS,
  },
  {
    id: "ai",
    label: "AI",
    title: "AI",
    group: "Admin",
    icon: <AiMark size={16} tone="current" />,
    description:
      "Which AI features, models and permissions this workspace uses, and what it costs.",
    keywords: [
      "agent",
      "models",
      "budget",
      "credits",
      "usage",
      "privacy",
      "zero retention",
      "instructions",
      "activity",
      "writing tools",
      "autofill",
    ],
    roles: ADMINS,
  },
  {
    id: "identity",
    label: "Identity",
    group: "Admin",
    icon: <Fingerprint size={16} />,
    description: "How people sign in and join this workspace.",
    keywords: [
      "discord server",
      "role mapping",
      "sign in",
      "password",
      "invite links",
      "provisioning",
    ],
    roles: ADMINS,
  },
  {
    id: "jobs",
    label: "Background jobs",
    group: "Admin",
    icon: <Clock size={16} />,
    description: "Work that failed after retrying, like imports and exports.",
    keywords: ["queue", "failed", "retry"],
    roles: ADMINS,
  },
];

const GROUP_ORDER: Group[] = ["Account", "Workspace", "Features", "Admin"];

const ALIASES: Record<string, TabId> = {
  "": "account",
  status: "profile",
  banner: "profile",
  avatar: "profile",
  password: "account",
  appearance: "preferences",
  accounts: "desktop",
  app: "desktop",
  theme: "preferences",
  billing: "plan",
  upgrade: "plan",
  general: "workspace",
  people: "members",
  "invite-links": "members",
  "api-tokens": "developer",
  api: "developer",
  tokens: "developer",
  webhooks: "connections",
  integrations: "connections",
  grafana: "connections",
  "role-mappings": "identity",
  discord: "identity",
  publish: "public-pages",
  "custom-emoji": "emoji",
};

const tabsFor = (role: Role, inDesktopApp = false, hasPhoenix = false) =>
  TABS.filter(
    (t) =>
      (!t.roles || t.roles.includes(role)) &&
      (!t.desktopOnly || inDesktopApp) &&
      (!t.phoenixOnly || hasPhoenix),
  );

export function resolveSettingsTab(
  id: string | undefined,
  role: Role,
  inDesktopApp = false,
): TabId {
  const allowed = tabsFor(role, inDesktopApp);
  const wanted = ALIASES[id ?? ""] ?? (id as TabId);
  return allowed.some((t) => t.id === wanted) ? wanted : "account";
}

const normalise = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

type SearchHit = { tab: Tab; match: string | null };

function searchTabs(tabs: Tab[], query: string): SearchHit[] {
  const q = normalise(query);
  if (!q) return tabs.map((tab) => ({ tab, match: null }));
  const out: SearchHit[] = [];
  for (const tab of tabs) {
    if (normalise(tab.label).includes(q) || normalise(tab.group).includes(q)) {
      out.push({ tab, match: null });
      continue;
    }
    const keyword = tab.keywords.find((k) => normalise(k).includes(q));
    if (keyword) out.push({ tab, match: keyword });
  }
  return out;
}

type SharedData = {
  ws?: any;
  ts?: any;
  members?: any;
  roleMappings?: any;
  notifs?: any;
  storage?: any;
};

export function SettingsDialog({
  open,
  onOpenChange,
  initialTab = "account",
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initialTab?: string;
}) {
  const { user } = useWorkspace();
  const isAdmin = user.role === "owner" || user.role === "admin";
  const aiState = useAi();
  // With no provider key, or AI switched off for the whole Easel, nothing AI shows anywhere.
  const aiExists = aiState.reason !== "not_configured" && aiState.reason !== "platform_off";
  // Desktop's own settings show only inside the app (and only once the page knows it's in one).
  const inDesktopApp = open && hasDesktopSettings();
  const phoenix = useDesktopPhoenix(open);
  const hasPhoenix = !!phoenix;
  const tabs = useMemo(
    () => tabsFor(user.role, inDesktopApp, hasPhoenix).filter((t) => t.id !== "ai" || aiExists),
    [user.role, aiExists, inDesktopApp, hasPhoenix],
  );
  const [tab, setTab] = useState<TabId>(() => resolveSettingsTab(initialTab, user.role));
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState<string | null>(null);
  const [data, setData] = useState<SharedData>({});
  const isMobile = useIsMobile();
  const [showNav, setShowNav] = useState(
    () => resolveSettingsTab(initialTab, user.role) === "account",
  );
  const contentRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setTab(resolveSettingsTab(initialTab, user.role, inDesktopApp));
    setShowNav(resolveSettingsTab(initialTab, user.role, inDesktopApp) === "account");
  }, [open, initialTab, user.role, inDesktopApp]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      const guest = user.role === "guest";
      const [ws, ts, members, roleMappings, notifs, storage] = await Promise.all([
        apiGet("/api/workspace").catch(() => null),
        guest ? null : apiGet("/api/teamspaces").catch(() => null),
        guest ? null : apiGet("/api/members").catch(() => null),
        isAdmin ? apiGet("/api/role-mappings").catch(() => null) : null,
        apiGet("/api/notifications/prefs").catch(() => null),
        isAdmin ? apiGet("/api/workspace?storage=1").catch(() => null) : null,
      ]);
      if (!cancelled) setData({ ws, ts, members, roleMappings, notifs, storage });
    })();
    return () => {
      cancelled = true;
    };
  }, [open, isAdmin, user.role]);

  const hits = useMemo(() => searchTabs(tabs, query), [tabs, query]);
  const groups = useMemo(
    () =>
      GROUP_ORDER.map((name) => ({ name, hits: hits.filter((h) => h.tab.group === name) })).filter(
        (g) => g.hits.length,
      ),
    [hits],
  );
  const flat = useMemo(() => groups.flatMap((g) => g.hits), [groups]);
  const active = tabs.find((t) => t.id === tab) ?? tabs[0]!;

  const select = useCallback(
    (hit: SearchHit) => {
      setTab(hit.tab.id);
      setHighlight(hit.match ?? (query.trim() ? query.trim() : null));
      setShowNav(false);
      contentRef.current?.scrollTo({ top: 0 });
    },
    [query],
  );

  const go = useCallback(
    (id: string) => {
      setTab(resolveSettingsTab(id, user.role));
      setShowNav(false);
      contentRef.current?.scrollTo({ top: 0 });
    },
    [user.role],
  );

  useEffect(() => {
    if (!highlight) return;
    const needle = normalise(highlight);
    let tries = 0;
    let timer = 0;
    const find = () => {
      const root = contentRef.current;
      if (!root) return;
      const candidates = root.querySelectorAll<HTMLElement>(
        "[data-settings-row], .easel-settings-section-title",
      );
      const hit = [...candidates].find((el) => normalise(el.textContent ?? "").includes(needle));
      if (hit) {
        const target = hit.closest<HTMLElement>("[data-settings-row]") ?? hit;
        target.scrollIntoView({ block: "center" });
        target.classList.remove("easel-settings-hit");
        void target.offsetWidth;
        target.classList.add("easel-settings-hit");
        setHighlight(null);
        return;
      }
      if (++tries < 20) timer = window.setTimeout(find, 100);
      else setHighlight(null);
    };
    timer = window.setTimeout(find, 60);
    return () => window.clearTimeout(timer);
  }, [highlight, tab]);

  const onNavKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    const items = [
      ...(navRef.current?.querySelectorAll<HTMLButtonElement>("[data-settings-nav]") ?? []),
    ];
    if (!items.length) return;
    e.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? items.length - 1
          : e.key === "ArrowDown"
            ? Math.min(items.length - 1, index + 1)
            : index <= 0
              ? -1
              : index - 1;
    if (next < 0) searchRef.current?.focus();
    else items[next]?.focus();
  };

  const roleData = useMemo(() => {
    const list = data.members?.members ?? data.members?.users ?? [];
    return list.map((m: any) => ({
      id: m.id,
      name: m.global_name || m.name || m.username,
      username: m.username ?? m.name,
      avatarUrl: m.avatar_url ?? m.avatarUrl ?? null,
      email: m.email ?? null,
      role: m.role,
      disabled: !!m.disabled,
      lastSeenAt: m.last_seen_at ?? m.lastSeenAt ?? null,
    }));
  }, [data.members]);

  const pane = (() => {
    switch (active.id) {
      case "account":
        return <AccountSettings user={user} />;
      case "profile":
        return <ProfileSettings />;
      case "preferences":
        return <PreferencesSettings />;
      case "notifications":
        return data.notifs ? (
          <NotificationSettings prefs={data.notifs.prefs ?? data.notifs} />
        ) : (
          <SettingsSkeleton />
        );
      case "sidebar":
        return <SidebarSettings />;
      case "desktop":
        return <DesktopSettingsPane />;
      case "phoenix":
        return phoenix ? <PhoenixSettings phoenix={phoenix} /> : null;
      case "workspace":
        return data.ws?.workspace ? (
          <WorkspaceSettingsForm
            workspace={{
              id: data.ws.workspace.id,
              name: data.ws.workspace.name,
              slug: data.ws.workspace.slug,
              settings: data.ws.workspace.settingsJson ?? {},
              iconFileId: data.ws.workspace.iconFileId ?? null,
            }}
            canManage={isAdmin}
          />
        ) : (
          <SettingsSkeleton />
        );
      case "plan":
        return <PlanPane />;
      case "members":
        return data.members ? (
          <MembersSettings
            members={roleData}
            canManage={isAdmin}
            isOwner={user.role === "owner"}
            discordLinked={!!data.ws?.workspace?.discordGuildId}
          />
        ) : (
          <SettingsSkeleton />
        );
      case "guests":
        return <GuestsSettings canManage={isAdmin} />;
      case "teamspaces":
        if (isAdmin)
          return (
            <TeamspacesAdmin
              members={roleData.map((m: any) => ({
                id: m.id,
                name: m.name,
                avatarUrl: m.avatarUrl,
              }))}
            />
          );
        return data.ts?.teamspaces ? (
          <TeamspaceSettings
            teamspaces={data.ts.teamspaces}
            members={roleData.map((m: any) => ({ id: m.id, name: m.name, avatarUrl: m.avatarUrl }))}
            canManage={false}
          />
        ) : (
          <SettingsSkeleton />
        );
      case "import":
        return (
          <ImportSettings
            teamspaces={(data.ts?.teamspaces ?? []).map((t: any) => ({ id: t.id, name: t.name }))}
          />
        );
      case "storage":
        return data.storage?.storage ? (
          <StorageSettings stats={data.storage.storage} />
        ) : (
          <SettingsSkeleton />
        );
      case "connections":
        return <ConnectionsSettings canManage={isAdmin} />;
      case "public-pages":
        return <PublicPagesSettings />;
      case "emoji":
        return <EmojiSettings />;
      case "stickers":
        return <StickerSettings />;
      case "developer":
        return <DeveloperSettings canManage={isAdmin} />;
      case "security":
        return <SecuritySettings canManage={isAdmin} />;
      case "ai":
        return <AiSettings canManage={isAdmin} />;
      case "identity":
        return data.ws?.workspace ? (
          <IdentitySettings
            workspace={data.ws.workspace}
            mappings={data.roleMappings?.mappings ?? []}
            guildRoles={data.roleMappings?.guildRoles ?? []}
            isOwner={user.role === "owner"}
          />
        ) : (
          <SettingsSkeleton />
        );
      case "jobs":
        return <JobsSettings />;
    }
  })();

  const navRowClass = (selected: boolean) =>
    cn(
      "easel-settings-nav-row",
      isMobile ? "h-11 text-[15px]" : "h-[28px] text-[14px]",
      selected && !isMobile && "is-active",
    );

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="easel-overlay fixed inset-0 z-50 bg-[var(--bg-overlay)]" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className={cn(
            "easel-settings-dialog z-50 flex overflow-hidden bg-[var(--bg-primary)]",
            isMobile ? "easel-drawer fixed inset-0" : "easel-modal fixed left-1/2 top-1/2",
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
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            // On a phone, focusing the search box would raise the keyboard over the list.
            if (isMobile) {
              e.currentTarget instanceof HTMLElement && e.currentTarget.focus();
              return;
            }
            navRef.current
              ?.querySelector<HTMLButtonElement>(
                `[data-settings-nav][data-tab-id="${resolveSettingsTab(initialTab, user.role)}"]`,
              )
              ?.focus();
          }}
        >
          <DialogPrimitive.Title className="sr-only">Settings</DialogPrimitive.Title>
          <nav
            aria-label="Settings"
            className={cn(
              "easel-settings-nav flex shrink-0 flex-col bg-[var(--bg-sidebar)]",
              isMobile ? (showNav ? "w-full" : "hidden") : "w-[240px]",
            )}
          >
            <div className={cn("px-2 pt-2", isMobile && "px-3 pr-12")}>
              <div className="easel-settings-search">
                <Search size={14} className="shrink-0 text-[var(--text-tertiary)]" />
                <input
                  ref={searchRef}
                  data-bare
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && query) {
                      e.preventDefault();
                      e.stopPropagation();
                      setQuery("");
                    } else if (e.key === "Enter" && flat[0]) {
                      e.preventDefault();
                      select(flat[0]);
                    } else if (e.key === "ArrowDown") {
                      e.preventDefault();
                      navRef.current
                        ?.querySelector<HTMLButtonElement>("[data-settings-nav]")
                        ?.focus();
                    }
                  }}
                  placeholder="Search settings"
                  aria-label="Search settings"
                  className="w-full min-w-0 bg-transparent text-[14px] outline-none placeholder:text-[var(--text-tertiary)]"
                />
                {query ? (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      setQuery("");
                      searchRef.current?.focus();
                    }}
                    className="easel-hover -mr-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
                  >
                    <X size={14} />
                  </button>
                ) : null}
              </div>
            </div>
            <div
              ref={navRef}
              onKeyDown={onNavKeyDown}
              className={cn(
                "easel-scroll easel-touch-scroll flex-1 overflow-y-auto overscroll-contain pb-3",
                isMobile ? "px-3 pt-2" : "px-2 pt-1",
              )}
            >
              {groups.map((g) => (
                <div key={g.name} role="group" aria-label={g.name} className="mt-2 first:mt-1">
                  <div className="easel-settings-nav-label">{g.name}</div>
                  {g.name === "Account" && !query ? (
                    <div className="flex h-9 items-center gap-2 px-2">
                      <span className="flex w-[18px] shrink-0 justify-center">
                        <Avatar name={user.name} src={user.avatarUrl} userId={user.id} size={20} />
                      </span>
                      <div className="min-w-0 leading-[16px]">
                        <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                          {user.name}
                        </div>
                        <div className="truncate text-[12px] text-[var(--text-secondary)]">
                          {user.email ?? `@${user.username}`}
                        </div>
                      </div>
                    </div>
                  ) : null}
                  {g.hits.map((hit) => {
                    const selected = tab === hit.tab.id;
                    return (
                      <button
                        key={`${hit.tab.group}-${hit.tab.id}`}
                        type="button"
                        data-settings-nav
                        data-tab-id={hit.tab.id}
                        aria-current={selected ? "page" : undefined}
                        onClick={() => select(hit)}
                        className={navRowClass(selected)}
                      >
                        <span
                          aria-hidden
                          className="flex w-[18px] shrink-0 items-center justify-center text-[var(--text-secondary)]"
                        >
                          {hit.tab.icon}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-left">
                          {hit.tab.label}
                          {hit.match ? (
                            <span className="ml-1.5 text-[12px] font-normal text-[var(--text-tertiary)]">
                              {hit.match}
                            </span>
                          ) : null}
                        </span>
                        {isMobile ? (
                          <ChevronRight
                            size={16}
                            className="shrink-0 text-[var(--text-tertiary)]"
                          />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ))}
              {!flat.length ? (
                <div
                  role="status"
                  className="easel-fade px-2 py-4 text-[13px] text-[var(--text-secondary)] [overflow-wrap:anywhere]"
                >
                  No settings match “{query.trim()}”.
                </div>
              ) : null}
            </div>
          </nav>

          <div
            ref={contentRef}
            className={cn(
              "easel-touch-scroll easel-scroll relative min-w-0 flex-1 overflow-y-auto overscroll-contain",
              isMobile && showNav && "hidden",
            )}
          >
            <div className="easel-settings-content">
              {isMobile && !showNav ? (
                // Sticky, so the close button always sits on this bar and never on top of a control.
                <div className="sticky top-0 z-[5] -mx-4 -mt-3.5 mb-1 flex bg-[var(--bg-primary)] px-4 pb-1 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowNav(true)}
                    className="easel-hover -ml-1.5 flex h-9 items-center gap-1 rounded-[6px] px-1.5 text-[14px] font-medium text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)] active:bg-[var(--bg-active)]"
                  >
                    <ChevronLeft size={16} />
                    Settings
                  </button>
                </div>
              ) : null}
              <div key={active.id} className="easel-settings-pane">
                <SettingsNavProvider value={go}>
                  <ErrorBoundary label={active.label} resetKey={active.id}>
                    <PaneFrame tab={active}>{pane}</PaneFrame>
                  </ErrorBoundary>
                </SettingsNavProvider>
              </div>
            </div>
          </div>
          <DialogPrimitive.Close
            className="easel-hover easel-tap-target absolute right-3 z-10 flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)] active:bg-[var(--bg-active)]"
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

/** Panes render sections; the dialog gives each one its header. The sidebar pane brings its own. */
function PaneFrame({ tab, children }: { tab: Tab; children: ReactNode }) {
  // Rows that replace a skeleton fade in; a pane that never waited is already fading in as a whole.
  const waited = useRef(false);
  const loading = isValidElement(children) && children.type === SettingsSkeleton;
  if (loading) waited.current = true;
  const body = !loading && waited.current ? <div className="easel-fade">{children}</div> : children;
  if (tab.id === "sidebar") return <>{body}</>;
  return (
    <SettingsPage title={tab.title ?? tab.label} description={tab.description}>
      {body}
    </SettingsPage>
  );
}
