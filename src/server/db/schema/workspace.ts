import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { json, timestamps } from "./_shared";

export type WorkspaceSettings = {
  publicDomainSlug?: string;
  versionRetention: { fullDays: number; dailyDays: number; weeklyDays: number };
  storageQuotaBytes: number;
  perFileLimitBytes: number;
  discordInviteUrl?: string;
  adminsSeePrivateTeamspaces: boolean;
  startWeekOn: 0 | 1;
  allowAnonymousForms: boolean;
};

export const workspace = sqliteTable("workspace", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  iconFileId: text("icon_file_id"),
  slug: text("slug").notNull(),
  settingsJson: json<WorkspaceSettings>("settings_json").notNull(),
  ...timestamps,
});
