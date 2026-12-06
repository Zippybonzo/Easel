import { rateLimited } from "@/lib/errors";
import { json, parseBody, route } from "@/server/api/handler";
import { presignUpload } from "@/server/files";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const { user } = ctx;
  const limit = await rateLimit(`presign:${user.id}`, 120, 60);
  if (!limit.ok) throw rateLimited("Too many uploads — please wait a minute");
  const body = await parseBody(
    request,
    z.object({
      name: z.string().min(1).max(300),
      mime: z.string().min(1).max(200),
      size: z.number().int().min(0),
      sha256: z.string().length(64),
      teamspaceId: z.string().nullable().optional(),
    }),
  );
  return json(await presignUpload({ ...body, userId: user.id, workspaceId: ctx.workspace.id }));
});
