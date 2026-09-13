import { forbidden } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { getWorkspace, storageStats, updateWorkspace } from "@/server/db/queries/workspace";
import { z } from "zod";

export const GET = route(async (request) => {
  const { user } = await requireAuthContext();
  const workspace = await getWorkspace();
  const includeStorage = new URL(request.url).searchParams.get("storage") === "1";
  return json({
    workspace,
    storage: includeStorage ? await storageStats() : undefined,
  });
});

export const PATCH = route(async (request) => {
  const { user } = await requireAuthContext();
  if (!["owner", "admin"].includes(user.role))
    throw forbidden("Only admins can change workspace settings");
  const body = await parseBody(
    request,
    z.object({
      name: z.string().max(120).optional(),
      slug: z.string().max(120).optional(),
      iconFileId: z.string().nullable().optional(),
      settings: z.record(z.any()).optional(),
    }),
  );
  return json({ workspace: await updateWorkspace(body as any) });
});
