import { badRequest } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import {
  createDatabaseFromTemplate,
  linkExistingDatabase,
} from "@/server/templates/database-apply";
import { requestedWorkspaceId } from "@/server/tenancy/context";
import { z } from "zod";

const layout = z.enum([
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
]);

const target = z.union([
  z.object({ pageId: z.string().min(1).max(64) }),
  z.object({
    parentType: z.enum(["teamspace", "page", "workspace_private"]),
    parentId: z.string().min(1).max(64).nullable(),
  }),
]);

const body = z.object({
  target,
  templateId: z.string().min(1).max(64).optional(),
  features: z.array(z.string().min(1).max(64)).max(64).optional(),
  layout: layout.optional(),
  linkSourceId: z.string().min(1).max(64).optional(),
});

export const POST = route(async (request) => {
  const { user } = await requireAuthContext();
  const input = await parseBody(request, body);
  const chosen = [input.templateId, input.layout, input.linkSourceId].filter(Boolean).length;
  if (chosen !== 1) throw badRequest("Pick exactly one of a template, a layout or a data source");
  const workspaceId = await requestedWorkspaceId();
  const result = input.linkSourceId
    ? await linkExistingDatabase(user, input.target, input.linkSourceId, workspaceId)
    : await createDatabaseFromTemplate(
        user,
        input.target,
        input.templateId
          ? { templateId: input.templateId, features: input.features }
          : { layout: input.layout! },
        workspaceId,
      );
  await invalidateSidebar();
  return json(result, { status: 201 });
});
