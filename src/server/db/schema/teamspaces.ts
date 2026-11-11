import type { TeamspaceSettings } from "@/lib/teamspace-settings";
import { index, primaryKey, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { bool, json, timestamps } from "./_shared";

export const teamspaceAccess = ["open", "closed", "private"] as const;
export type TeamspaceAccess = (typeof teamspaceAccess)[number];
export const teamspaceRoles = ["owner", "editor", "commenter", "viewer"] as const;
export type TeamspaceRole = (typeof teamspaceRoles)[number];

export const teamspaces = sqliteTable(
  "teamspaces",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    icon: text("icon"),
    description: text("description"),
    access: text("access").$type<TeamspaceAccess>().notNull().default("open"),
    defaultRole: text("default_role")
      .$type<Exclude<TeamspaceRole, "owner">>()
      .notNull()
      .default("editor"),
    archived: bool("archived").notNull().default(0),
    sortIndex: real("sort_index").notNull().default(0),
    settingsJson: json<Partial<TeamspaceSettings>>("settings_json"),
    workspaceId: text("workspace_id"),
    ...timestamps,
  },
  (t) => [
    index("teamspaces_sort_idx").on(t.sortIndex),
    index("teamspaces_ws_idx").on(t.workspaceId, t.sortIndex),
  ],
);

export const teamspaceMembers = sqliteTable(
  "teamspace_members",
  {
    teamspaceId: text("teamspace_id").notNull(),
    userId: text("user_id").notNull(),
    role: text("role").$type<TeamspaceRole>().notNull().default("editor"),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.teamspaceId, t.userId] }),
    index("teamspace_members_user_idx").on(t.userId),
  ],
);

export const teamspaceDiscordRoles = sqliteTable(
  "teamspace_discord_roles",
  {
    teamspaceId: text("teamspace_id").notNull(),
    discordRoleId: text("discord_role_id").notNull(),
    grantedRole: text("granted_role").$type<TeamspaceRole>().notNull().default("editor"),
    ...timestamps,
  },
  (t) => [primaryKey({ columns: [t.teamspaceId, t.discordRoleId] })],
);

export const discordRoleMappings = sqliteTable("discord_role_mappings", {
  discordRoleId: text("discord_role_id").primaryKey(),
  workspaceRole: text("workspace_role").notNull(),
  label: text("label"),
  ...timestamps,
});
