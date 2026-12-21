import type { SessionUser } from "@/server/auth/session";
import { all } from "@/server/db/client";
import { filterVisiblePageIds } from "@/server/permissions/resolve";
import { DATE_PROPERTY_TYPES } from "./events";

export type CalendarSourceDatabase = {
  id: string;
  title: string;
  icon: unknown;
  properties: { id: string; name: string; type: string }[];
  /** Left unticked until the member ticks it: somebody's Mail, where every email is a date. */
  optIn?: boolean;
};

const MAX_DATABASES = 500;

export async function listCalendarSources(
  workspaceId: string,
  viewer: SessionUser,
): Promise<CalendarSourceDatabase[]> {
  const rows = await all<{
    id: string;
    title: string;
    icon_json: string | null;
    prop_id: string;
    prop_name: string;
    prop_type: string;
    mail: number;
  }>(
    `SELECT p.id, p.title, p.icon_json, pr.id AS prop_id, pr.name AS prop_name, pr.type AS prop_type,
       EXISTS (SELECT 1 FROM mail_users mu WHERE mu.database_id = p.id) AS mail
     FROM pages p
     JOIN properties pr ON pr.database_id = p.id AND pr.deleted_at IS NULL
       AND pr.type IN (${DATE_PROPERTY_TYPES.map((t) => `'${t}'`).join(",")})
     WHERE p.workspace_id = ? AND p.kind = 'database' AND p.archived = 0
     ORDER BY p.title COLLATE NOCASE, p.id, pr.sort_index
     LIMIT ${MAX_DATABASES * 4}`,
    [workspaceId],
  );
  const visible = await filterVisiblePageIds(viewer, [...new Set(rows.map((r) => r.id))]);
  const out = new Map<string, CalendarSourceDatabase>();
  for (const row of rows) {
    if (!visible.has(row.id)) continue;
    let entry = out.get(row.id);
    if (!entry) {
      if (out.size >= MAX_DATABASES) continue;
      let icon: unknown = null;
      try {
        icon = row.icon_json ? JSON.parse(row.icon_json) : null;
      } catch {}
      entry = {
        id: row.id,
        title: row.title || "Untitled",
        icon,
        properties: [],
        optIn: !!row.mail,
      };
      out.set(row.id, entry);
    }
    entry.properties.push({ id: row.prop_id, name: row.prop_name, type: row.prop_type });
  }
  return [...out.values()];
}
