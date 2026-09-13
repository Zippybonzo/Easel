import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { all } from "@/server/db/client";
import { createDatabase } from "@/server/db/queries/properties";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import { filterVisiblePageIds, requirePermission } from "@/server/permissions";
import { z } from "zod";

const body = z.object({
  parentType: z.enum(["teamspace", "page", "database", "workspace_private"]),
  parentId: z.string().nullable(),
  title: z.string().max(2000).default("Untitled"),
  isInline: z.boolean().default(false),
  layout: z
    .enum(["table", "board", "gallery", "list", "calendar", "timeline", "chart", "form"])
    .default("table"),
});

export const GET = route(async () => {
  const { user } = await requireAuthContext();
  const rows = await all<{ id: string; title: string }>(
    "SELECT id, title FROM pages WHERE kind = 'database' AND archived = 0 ORDER BY title LIMIT 200",
  );
  const visible = await filterVisiblePageIds(
    user,
    rows.map((r) => r.id),
  );
  return json({ databases: rows.filter((r) => visible.has(r.id)) });
});

export const POST = route(async (request) => {
  const { user } = await requireAuthContext();
  const input = await parseBody(request, body);
  if (input.parentId && ["page", "database"].includes(input.parentType))
    await requirePermission(user, input.parentId, "edit");
  const created = await createDatabase({
    ...input,
    title: input.title ?? "Untitled",
    actorId: user.id,
  });
  await invalidateSidebar();
  return json(created, { status: 201 });
});
