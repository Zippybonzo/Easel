import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { all } from "@/server/db/client";
import { pickableDatabases } from "@/server/db/queries/database-picker";
import { createDatabase } from "@/server/db/queries/properties";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import { filterVisiblePageIds } from "@/server/permissions";
import { requireParentPermission } from "@/server/permissions/targets";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

const body = z.object({
  parentType: z.enum(["teamspace", "page", "database", "workspace_private"]),
  parentId: z.string().nullable(),
  title: z.string().max(2000).default("Untitled"),
  isInline: z.boolean().default(false),
  layout: z
    .enum([
      "table",
      "board",
      "gallery",
      "list",
      "calendar",
      "timeline",
      "chart",
      "map",
      "feed",
      "form",
      "dashboard",
    ])
    .default("table"),
});

export const GET = route(async (request) => {
  const { user, workspace } = await requireWorkspaceContext();
  const url = new URL(request.url);
  if (url.searchParams.get("picker") === "1")
    return json({
      databases: await pickableDatabases(
        user,
        workspace.id,
        (url.searchParams.get("q") ?? "").slice(0, 200),
      ),
    });
  const rows = await all<{ id: string; title: string }>(
    "SELECT id, title FROM pages WHERE workspace_id = ? AND kind = 'database' AND archived = 0 ORDER BY title LIMIT 200",
    [workspace.id],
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
  const { workspaceId } = await requireParentPermission(
    user,
    input.parentType,
    input.parentId,
    "edit",
    input.parentType === "workspace_private"
      ? (await requireWorkspaceContext()).workspace.id
      : null,
  );
  const created = await createDatabase({
    ...input,
    title: input.title ?? "Untitled",
    actorId: user.id,
    workspaceId,
  });
  await invalidateSidebar();
  return json(created, { status: 201 });
});
