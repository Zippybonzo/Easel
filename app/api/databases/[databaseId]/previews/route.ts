import { extractPreview } from "@/database/views/feed/preview";
import { notFound } from "@/lib/errors";
import { json, parseBody, route } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import { all } from "@/server/db/client";
import { placeholders } from "@/server/db/in-list";
import { resolvePagePermission } from "@/server/permissions";
import { z } from "zod";

const body = z.object({
  pageIds: z.array(z.string()).max(60),
  full: z.boolean().optional(),
});

export const POST = route(async (request, { params }) => {
  const { databaseId } = await params;
  const auth = await getAuth();
  const level = await resolvePagePermission(auth?.user ?? null, databaseId);
  if (level === "none") throw notFound();
  const { pageIds, full } = await parseBody(request, body);
  const ids = [...new Set(pageIds)];
  if (!ids.length) return json({ previews: {} });

  const found = await all<{ page_id: string; snapshot_json: string | null }>(
    `SELECT d.page_id, d.snapshot_json FROM page_documents d
     JOIN pages p ON p.id = d.page_id
     WHERE p.database_id = ? AND p.archived = 0 AND d.page_id IN (${placeholders(ids)})`,
    [databaseId, ...ids],
  );

  const previews: Record<string, string[]> = {};
  for (const id of ids) previews[id] = [];
  for (const row of found) {
    let snapshot: unknown = null;
    try {
      snapshot = row.snapshot_json ? JSON.parse(row.snapshot_json) : null;
    } catch {
      snapshot = null;
    }
    previews[row.page_id] = extractPreview(snapshot, { full });
  }
  return json({ previews });
});
