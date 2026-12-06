import { forbidden } from "@/lib/errors";
import { json, parseBody, route } from "@/server/api/handler";
import { createEmoji, listEmoji } from "@/server/integrations/emoji";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

export const GET = route(async () => {
  const ctx = await requireWorkspaceContext();
  return json({ emoji: await listEmoji(ctx.workspace.id) });
});

export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  if (ctx.role === "guest") throw forbidden("Guests cannot add custom emoji");
  const body = await parseBody(
    request,
    z.object({ name: z.string().min(1).max(64), fileId: z.string().min(1).max(64) }),
  );
  const emoji = await createEmoji({
    workspaceId: ctx.workspace.id,
    user: ctx.user,
    name: body.name,
    fileId: body.fileId,
  });
  return json({ emoji }, { status: 201 });
});
