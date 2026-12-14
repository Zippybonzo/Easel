import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { bool, json, timestamps } from "./_shared";

export const workspaceRoles = ["owner", "admin", "member", "guest"] as const;
export type WorkspaceRole = (typeof workspaceRoles)[number];
export const membershipStatuses = ["active", "suspended", "removed"] as const;
export type MembershipStatus = (typeof membershipStatuses)[number];
export type MembershipStatusReason =
  | "left_guild"
  | "no_mapped_role"
  | "member_quota"
  | "removed_by_admin"
  | "left_workspace"
  | "legacy_disabled"
  | "suspended_by_operator";
export type RoleSource =
  | "guild_owner"
  | "guild_permission"
  | "mapping"
  | "default"
  | "invite"
  | "legacy"
  | "manual";

export type MembershipSource = "discord" | "invite" | "link";

export const workspaceMembers = sqliteTable(
  "workspace_members",
  {
    workspaceId: text("workspace_id").notNull(),
    userId: text("user_id").notNull(),
    role: text("role").$type<WorkspaceRole>().notNull(),
    roleSource: text("role_source").$type<RoleSource>().notNull(),
    status: text("status").$type<MembershipStatus>().notNull().default("active"),
    statusReason: text("status_reason").$type<MembershipStatusReason>(),
    statusChangedAt: text("status_changed_at"),
    statusChangedBy: text("status_changed_by"),
    source: text("source").$type<MembershipSource>().notNull(),
    discordRolesJson: json<string[]>("discord_roles_json").notNull(),
    discordNick: text("discord_nick"),
    invitedBy: text("invited_by"),
    joinedAt: text("joined_at").notNull(),
    lastActiveAt: text("last_active_at"),
    syncedAt: text("synced_at"),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.userId] }),
    index("workspace_members_user_idx").on(t.userId, t.status),
    index("workspace_members_ws_idx").on(t.workspaceId, t.status, t.role),
  ],
);

export const workspaceRoleMappings = sqliteTable(
  "workspace_role_mappings",
  {
    workspaceId: text("workspace_id").notNull(),
    discordRoleId: text("discord_role_id").notNull(),
    workspaceRole: text("workspace_role").$type<Exclude<WorkspaceRole, "owner">>().notNull(),
    label: text("label"),
    createdBy: text("created_by"),
    ...timestamps,
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.discordRoleId] })],
);

export const workspaceQuotas = sqliteTable("workspace_quotas", {
  workspaceId: text("workspace_id").primaryKey(),
  storageBytes: integer("storage_bytes").notNull(),
  perFileBytes: integer("per_file_bytes").notNull(),
  maxPages: integer("max_pages").notNull(),
  maxMembers: integer("max_members").notNull(),
  maxGuests: integer("max_guests").notNull(),
  guestInvitesPerDay: integer("guest_invites_per_day").notNull(),
  exportsPerDay: integer("exports_per_day").notNull(),
  apiTokensPerUser: integer("api_tokens_per_user").notNull(),
  /** 1 when an operator set these by hand: they win over the plan's limits until a plan is applied. */
  custom: integer("custom", { mode: "number" }).notNull().default(0),
  updatedBy: text("updated_by"),
  ...timestamps,
});

export type WorkspaceRequestStatus = "pending" | "approved" | "rejected" | "withdrawn";

export const workspaceRequests = sqliteTable(
  "workspace_requests",
  {
    id: text("id").primaryKey(),
    discordGuildId: text("discord_guild_id"),
    guildName: text("guild_name"),
    guildIcon: text("guild_icon"),
    requestedBy: text("requested_by").notNull(),
    requesterRelation: text("requester_relation").$type<"owner" | "manager">(),
    requestedName: text("requested_name").notNull(),
    requestedSlug: text("requested_slug").notNull(),
    message: text("message"),
    status: text("status").$type<WorkspaceRequestStatus>().notNull().default("pending"),
    reviewedBy: text("reviewed_by"),
    reviewedAt: text("reviewed_at"),
    reviewNote: text("review_note"),
    workspaceId: text("workspace_id"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("workspace_requests_pending_uq")
      .on(t.discordGuildId)
      .where(sql`status = 'pending'`),
    index("workspace_requests_status_idx").on(t.status, t.createdAt),
    index("workspace_requests_user_idx").on(t.requestedBy, t.createdAt),
  ],
);

export const workspaceInvites = sqliteTable(
  "workspace_invites",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    pageId: text("page_id").notNull(),
    role: text("role").$type<"view" | "comment" | "edit">().notNull().default("view"),
    tokenHash: text("token_hash").notNull(),
    targetDiscordId: text("target_discord_id"),
    createdBy: text("created_by").notNull(),
    maxUses: integer("max_uses").notNull().default(1),
    uses: integer("uses").notNull().default(0),
    expiresAt: text("expires_at").notNull(),
    revokedAt: text("revoked_at"),
    lastUsedBy: text("last_used_by"),
    lastUsedAt: text("last_used_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("workspace_invites_token_uq").on(t.tokenHash),
    index("workspace_invites_ws_idx").on(t.workspaceId, t.createdAt),
    index("workspace_invites_page_idx").on(t.pageId),
  ],
);

export const workspaceJoinLinks = sqliteTable(
  "workspace_join_links",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    token: text("token").notNull(),
    createdBy: text("created_by").notNull(),
    maxUses: integer("max_uses"),
    uses: integer("uses").notNull().default(0),
    expiresAt: text("expires_at"),
    revokedAt: text("revoked_at"),
    lastUsedAt: text("last_used_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("workspace_join_links_token_uq").on(t.token),
    index("workspace_join_links_ws_idx").on(t.workspaceId, t.createdAt),
  ],
);

export const workspaceUsageDaily = sqliteTable(
  "workspace_usage_daily",
  {
    workspaceId: text("workspace_id").notNull(),
    day: text("day").notNull(),
    pages: integer("pages").notNull(),
    databases: integer("databases").notNull(),
    databaseRows: integer("database_rows").notNull(),
    files: integer("files").notNull(),
    storageBytes: integer("storage_bytes").notNull(),
    docBytes: integer("doc_bytes").notNull(),
    members: integer("members").notNull(),
    guests: integer("guests").notNull(),
    active1d: integer("active_1d").notNull(),
    active30d: integer("active_30d").notNull(),
    edits: integer("edits").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.day] }),
    index("workspace_usage_day_idx").on(t.day),
  ],
);

export const platformAdmins = sqliteTable("platform_admins", {
  userId: text("user_id").primaryKey(),
  grantedBy: text("granted_by"),
  grantedAt: text("granted_at").notNull(),
  note: text("note"),
  /** What this administrator may do in the console; see `lib/admin-rbac`. */
  role: text("role")
    .$type<"owner" | "admin" | "support" | "billing" | "developer" | "viewer">()
    .notNull()
    .default("admin"),
  revokedAt: text("revoked_at"),
  revokedBy: text("revoked_by"),
});

export const adminAuditLog = sqliteTable(
  "admin_audit_log",
  {
    id: text("id").primaryKey(),
    createdAt: text("created_at").notNull(),
    actorUserId: text("actor_user_id"),
    actorKind: text("actor_kind").$type<"platform_admin" | "env_admin" | "system">().notNull(),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id"),
    workspaceId: text("workspace_id"),
    reason: text("reason"),
    metadataJson: json<Record<string, unknown>>("metadata_json").notNull(),
    ipHash: text("ip_hash"),
    visibleToWorkspace: bool("visible_to_workspace").notNull().default(0),
  },
  (t) => [
    index("admin_audit_created_idx").on(t.createdAt),
    index("admin_audit_ws_idx").on(t.workspaceId, t.createdAt),
  ],
);

export const adminInspectSessions = sqliteTable(
  "admin_inspect_sessions",
  {
    id: text("id").primaryKey(),
    actorUserId: text("actor_user_id").notNull(),
    actorSessionId: text("actor_session_id").notNull(),
    subjectUserId: text("subject_user_id").notNull(),
    workspaceId: text("workspace_id").notNull(),
    reason: text("reason").notNull(),
    createdAt: text("created_at").notNull(),
    expiresAt: text("expires_at").notNull(),
    endedAt: text("ended_at"),
    pagesViewed: integer("pages_viewed").notNull().default(0),
  },
  (t) => [
    index("admin_inspect_actor_idx").on(t.actorUserId, t.endedAt),
    index("admin_inspect_ws_idx").on(t.workspaceId, t.createdAt),
  ],
);

/** Platform-wide switches set from the admin console, one JSON value per key. */
export const platformSettings = sqliteTable("platform_settings", {
  key: text("key").primaryKey(),
  valueJson: json<unknown>("value_json").notNull(),
  updatedBy: text("updated_by"),
  updatedAt: text("updated_at").notNull(),
});
