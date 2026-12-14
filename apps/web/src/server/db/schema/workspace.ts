import type { PageStyle } from "@/lib/page-style";
import { sql } from "drizzle-orm";
import { sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { bool, json, timestamps } from "./_shared";

export type WorkspaceSettings = {
  publicDomainSlug?: string;
  versionRetention: { fullDays: number; dailyDays: number; weeklyDays: number };
  storageQuotaBytes: number;
  perFileLimitBytes: number;
  discordInviteUrl?: string;
  adminsSeePrivateTeamspaces: boolean;
  startWeekOn: 0 | 1;
  allowAnonymousForms: boolean;
  pageAnalyticsEnabled?: boolean;
  /** Spelling, grammar and clarity underlines in the editor. On unless explicitly false. */
  spellcheckEnabled?: boolean;
  /**
   * Easel Chat (channels, groups, DMs). On unless explicitly false. Turning it off hides chat
   * and refuses its API, sockets and agent replies; nothing is deleted, so turning it back on
   * brings every conversation back as it was.
   */
  chatEnabled?: boolean;
  /**
   * Agents in Easel Chat: brought into conversations and answering when asked. On unless
   * explicitly false. They still need the Easel Agent or Custom agents AI feature.
   */
  chatAgents?: boolean;
  /**
   * Who can bring agents into a conversation: `everyone` (a channel's managers, anyone in a DM
   * or group; the default) or `admins` (workspace admins only).
   */
  chatAgentAdders?: "everyone" | "admins";
  publishing?: "members" | "admins" | "off";
  allowSearchIndexing?: boolean;
  guestInvites?: "members" | "admins" | "off";
  exports?: "members" | "admins";
  teamspaceCreation?: "members" | "admins";
  defaultTeamspaceIds?: string[];
  allowJoinLinks?: boolean;
  allowPasswordSignup?: boolean;
  /** The look new pages start with, saved from a page's Customize panel. */
  defaultPageStyle?: {
    style: Partial<PageStyle> | null;
    fullWidth: boolean;
    smallText: boolean;
    font: "default" | "serif" | "mono";
  } | null;
};

export const workspaceStatuses = ["active", "suspended", "deleted"] as const;
export type WorkspaceStatus = (typeof workspaceStatuses)[number];

export const workspace = sqliteTable(
  "workspace",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    iconFileId: text("icon_file_id"),
    slug: text("slug").notNull(),
    settingsJson: json<WorkspaceSettings>("settings_json").notNull(),
    discordGuildId: text("discord_guild_id"),
    discordGuildName: text("discord_guild_name"),
    discordGuildIcon: text("discord_guild_icon"),
    status: text("status").$type<WorkspaceStatus>().notNull().default("active"),
    statusReason: text("status_reason"),
    statusChangedAt: text("status_changed_at"),
    statusChangedBy: text("status_changed_by"),
    deletedAt: text("deleted_at"),
    purgeAfter: text("purge_after"),
    isDefault: bool("is_default").notNull().default(0),
    /** The plan this workspace is on; see `plans`. */
    planId: text("plan_id").notNull().default("free"),
    discordWebhookUrl: text("discord_webhook_url"),
    lastSyncAt: text("last_sync_at"),
    createdBy: text("created_by"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("workspace_slug_uq").on(t.slug),
    uniqueIndex("workspace_guild_uq").on(t.discordGuildId).where(sql`discord_guild_id IS NOT NULL`),
  ],
);
