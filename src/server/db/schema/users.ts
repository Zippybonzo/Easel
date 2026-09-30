import { index, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { bool, json, timestamps } from "./_shared";

export const userRoles = ["owner", "admin", "member", "guest"] as const;
export type UserRole = (typeof userRoles)[number];

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    discordId: text("discord_id").notNull(),
    username: text("username").notNull(),
    globalName: text("global_name"),
    avatarUrl: text("avatar_url"),
    email: text("email"),
    role: text("role").$type<UserRole>().notNull().default("member"),
    discordRolesJson: json<string[]>("discord_roles_json").notNull(),
    color: text("color").notNull(),
    prefsJson: json<Record<string, unknown>>("prefs_json"),
    lastSeenAt: text("last_seen_at"),
    disabled: bool("disabled").notNull().default(0),
    bannedAt: text("banned_at"),
    bannedReason: text("banned_reason"),
    ...timestamps,
  },
  (t) => [uniqueIndex("users_discord_id_uq").on(t.discordId), index("users_role_idx").on(t.role)],
);

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    expiresAt: text("expires_at").notNull(),
    ipHash: text("ip_hash"),
    ua: text("ua"),
    ...timestamps,
  },
  (t) => [index("sessions_user_idx").on(t.userId), index("sessions_exp_idx").on(t.expiresAt)],
);

export const apiTokens = sqliteTable(
  "api_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    scopes: json<string[]>("scopes").notNull(),
    lastUsedAt: text("last_used_at"),
    revokedAt: text("revoked_at"),
    workspaceId: text("workspace_id"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("api_tokens_hash_uq").on(t.tokenHash),
    index("api_tokens_user_idx").on(t.userId),
    index("api_tokens_ws_user_idx").on(t.workspaceId, t.userId),
  ],
);
