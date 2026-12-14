import { index, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Profiles (drizzle/0045). The row with `workspaceId = ''` is a person's default profile, shown
 * everywhere: status, availability, bio, pronouns and colours. A row with a workspace id
 * overrides those fields in that workspace and is the only place an avatar or banner can be
 * (they are uploads in that workspace, so they count against its storage quota). A null field
 * inherits from the default row. Read and written in `src/server/profiles`.
 */
export const userProfiles = sqliteTable(
  "user_profiles",
  {
    workspaceId: text("workspace_id").notNull().default(""),
    userId: text("user_id").notNull(),
    statusEmoji: text("status_emoji"),
    statusText: text("status_text"),
    statusExpiresAt: text("status_expires_at"),
    availability: text("availability").notNull().default("auto"),
    bio: text("bio"),
    pronouns: text("pronouns"),
    accent: text("accent"),
    accent2: text("accent2"),
    avatarFileId: text("avatar_file_id"),
    bannerFileId: text("banner_file_id"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.userId] }),
    index("user_profiles_user_idx").on(t.userId),
  ],
);
