import { zId, zPageCover, zPageIcon } from "@/lib/zod";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { createPage } from "@/server/db/queries/pages";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import { syncPageFileRefs } from "@/server/files";
import { requireParentPermission } from "@/server/permissions/targets";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

const body = z.object({
  parentType: z.enum(["teamspace", "page", "database", "workspace_private"]),
  parentId: z.string().nullable(),
  kind: z.enum(["page", "database"]).default("page"),
  title: z.string().max(2000).default(""),
  icon: zPageIcon.optional(),
  cover: zPageCover.optional(),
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
  const page = await createPage({ ...input, actorId: user.id, workspaceId });
  if (input.icon || input.cover)
    await syncPageFileRefs(page.id, { icon: input.icon ?? null, cover: input.cover ?? null }, user);
  await invalidateSidebar();
  return json({ id: page.id, page }, { status: 201 });
});
