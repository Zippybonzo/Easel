import { badRequest } from "@/lib/errors";
import { requireAi } from "@/server/ai/config";
import { normaliseDatabaseDraft } from "@/server/ai/database-draft-spec";
import { json, parseBody, route } from "@/server/api/handler";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import { createDatabaseFromTemplate } from "@/server/templates/database-apply";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

/**
 * Creates the database a draft describes, through the same builder the templates use. The
 * browser sends the draft back, so it is checked again here as if it came from the model: only a
 * spec that survives `normaliseDatabaseDraft` is built, and the usual permission checks for the
 * target apply. No model is called, so nothing is billed.
 */
export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  await requireAi(ctx, "autofill");
  const body = await parseBody(
    request,
    z.object({
      target: z.union([
        z.object({ pageId: z.string().min(1).max(64) }),
        z.object({
          parentType: z.enum(["teamspace", "page", "workspace_private"]),
          parentId: z.string().min(1).max(64).nullable(),
        }),
      ]),
      template: z.unknown(),
    }),
  );
  if (JSON.stringify(body.template ?? null).length > 40_000)
    throw badRequest("That draft is too large to create.");
  const { template } = normaliseDatabaseDraft(body.template);
  const result = await createDatabaseFromTemplate(
    ctx.user,
    body.target,
    { template },
    ctx.workspace.id,
  );
  await invalidateSidebar();
  return json(result, { status: 201 });
});
