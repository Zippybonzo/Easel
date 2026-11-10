import { forbidden } from "@/lib/errors";
import { zPageIcon } from "@/lib/zod";
import { json, route } from "@/server/api/handler";
import { createBaseRecord, listBases, openBase, toSummary } from "@/server/bases/registry";
import { starterBase } from "@/server/bases/starters";
import { readBody } from "@/server/bases/zod";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import { requireParentPermission } from "@/server/permissions/targets";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

export const GET = route(async () => {
  const ctx = await requireWorkspaceContext();
  if (ctx.role === "guest") return json({ bases: [] });
  const bases = await listBases(ctx.workspace.id, ctx.user);
  return json({ bases: bases.map((b) => ({ ...toSummary(b), access: b.access })) });
});

/** Creates a base: a page of kind "base" where it is placed, plus its own database. */
export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  if (ctx.role === "guest") throw forbidden("Guests cannot create bases");
  const input = await readBody(
    request,
    z.object({
      name: z.string().trim().max(200).default("Untitled base"),
      icon: zPageIcon.nullable().optional(),
      parentType: z.enum(["teamspace", "page", "workspace_private"]).default("workspace_private"),
      parentId: z.string().nullable().default(null),
      starter: z.enum(["blank", "tasks", "crm", "inventory"]).default("blank"),
    }),
  );
  const { workspaceId } = await requireParentPermission(
    ctx.user,
    input.parentType,
    input.parentId,
    "edit",
    ctx.workspace.id,
  );
  const base = await createBaseRecord({
    workspaceId,
    name: input.name || "Untitled base",
    icon: input.icon ?? null,
    createdBy: ctx.user.id,
    parentType: input.parentType,
    parentId: input.parentId,
  });
  const open = await openBase(base, "manage", ctx.user.id);
  await starterBase(open, input.starter);
  await invalidateSidebar();
  return json({ base: toSummary(base) }, { status: 201 });
});
