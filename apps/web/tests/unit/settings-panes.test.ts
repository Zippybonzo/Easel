import * as React from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

(globalThis as any).React = React;
const h = React.createElement;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push() {}, replace() {}, refresh() {}, prefetch() {} }),
  usePathname: () => "/w/easel",
  useSearchParams: () => new URLSearchParams(),
}));

const { ThemeProvider, WorkspaceProvider } = await import("@/ui/app/providers");
const { ToastProvider } = await import("@/ui/toast");
const { TooltipProvider } = await import("@/ui/tooltip");
const panes = {
  account: (await import("@/ui/app/settings/account")).AccountSettings,
  preferences: (await import("@/ui/app/settings/account")).PreferencesSettings,
  connections: (await import("@/ui/app/settings/connections")).ConnectionsSettings,
  developer: (await import("@/ui/app/settings/developer")).DeveloperSettings,
  emoji: (await import("@/ui/app/settings/emoji")).EmojiSettings,
  stickers: (await import("@/ui/app/settings/stickers")).StickerSettings,
  identity: (await import("@/ui/app/settings/identity")).IdentitySettings,
  publicPages: (await import("@/ui/app/settings/public-pages")).PublicPagesSettings,
  security: (await import("@/ui/app/settings/security")).SecuritySettings,
  teamspacesAdmin: (await import("@/ui/app/settings/teamspaces")).TeamspacesAdmin,
  teamspaces: (await import("@/ui/app/settings/teamspaces")).TeamspaceSettings,
  members: (await import("@/ui/app/settings/members")).MembersSettings,
  workspace: (await import("@/ui/app/settings/workspace")).WorkspaceSettingsForm,
  storage: (await import("@/ui/app/settings/storage")).StorageSettings,
  jobs: (await import("@/ui/app/settings/jobs")).JobsSettings,
  guests: (await import("@/ui/app/settings/guests")).GuestsSettings,
  notifications: (await import("@/ui/app/settings/notifications")).NotificationSettings,
};
const { resolveSettingsTab } = await import("@/ui/app/settings/dialog");

const user = {
  id: "u1",
  name: "Olivia",
  username: "olivia",
  avatarUrl: null,
  email: null,
  role: "owner" as const,
  color: "#000",
};

const render = (node: React.ReactNode) =>
  renderToString(
    h(
      ThemeProvider,
      null,
      h(
        WorkspaceProvider as any,
        {
          user,
          workspace: { id: "ws", slug: "easel", name: "Easel", iconFileId: null, startWeekOn: 1 },
          initialUnread: 0,
        },
        h(TooltipProvider, null, h(ToastProvider, null, node)),
      ),
    ),
  );

const P = (component: any, props: Record<string, unknown> = {}) => render(h(component, props));

describe("settings panes", () => {
  it("render without crashing", () => {
    const html = [
      P(panes.account, { user }),
      P(panes.preferences),
      P(panes.connections, { canManage: true }),
      P(panes.developer, { canManage: true }),
      P(panes.emoji),
      P(panes.stickers),
      P(panes.identity, {
        workspace: { slug: "easel", discordGuildId: "1", discordGuildName: "Art club" },
        mappings: [{ discordRoleId: "9", workspaceRole: "member", label: "Artists" }],
        guildRoles: [{ id: "9", name: "Artists" }],
        isOwner: true,
      }),
      P(panes.publicPages),
      P(panes.security, { canManage: true }),
      P(panes.teamspacesAdmin, { members: [] }),
      P(panes.teamspaces, {
        teamspaces: [
          { id: "t", name: "General", access: "open", defaultRole: "editor", members: [] },
        ],
        members: [],
        canManage: false,
      }),
      P(panes.members, {
        members: [
          {
            id: "u1",
            name: "Olivia",
            username: "olivia",
            avatarUrl: null,
            email: null,
            role: "owner",
            disabled: false,
            lastSeenAt: null,
          },
        ],
        canManage: true,
        isOwner: true,
      }),
      P(panes.workspace, {
        workspace: {
          id: "ws",
          name: "Easel",
          slug: "easel",
          settings: { versionRetention: { fullDays: 30, dailyDays: 90, weeklyDays: 365 } },
        },
        canManage: true,
      }),
      P(panes.storage, { stats: { totalBytes: 10, fileCount: 1, largest: [], orphaned: [] } }),
      P(panes.jobs, { failures: [] }),
      P(panes.guests, { canManage: true, guests: [], seats: null }),
      P(panes.notifications, { prefs: { inApp: {}, discordDm: {} } }),
    ].join("");
    expect(html).toContain("Role mapping");
    expect(html).toContain("Webhooks");
    expect(html).toContain("Version history");
  });

  it("resolves legacy and role-gated tab ids", () => {
    expect(resolveSettingsTab("api-tokens", "member")).toBe("developer");
    expect(resolveSettingsTab("invite-links", "admin")).toBe("members");
    expect(resolveSettingsTab("security", "member")).toBe("account");
    expect(resolveSettingsTab("teamspaces", "member")).toBe("teamspaces");
    expect(resolveSettingsTab("notifications", "guest")).toBe("notifications");
    expect(resolveSettingsTab("workspace", "guest")).toBe("account");
    expect(resolveSettingsTab("", "owner")).toBe("account");
  });
});
