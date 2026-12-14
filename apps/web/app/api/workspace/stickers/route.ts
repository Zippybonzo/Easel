import { forbidden } from "@/lib/errors";
import { json, parseBody, route } from "@/server/api/handler";
import { createSticker, listStickers } from "@/server/integrations/stickers";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

export const GET = route(async () => {
  const ctx = await requireWorkspaceContext();
  return json({ stickers: await listStickers(ctx.workspace.id) });
});

export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  if (ctx.role === "guest") throw forbidden("Guests cannot add stickers");
  const body = await parseBody(
    request,
    z.object({ name: z.string().min(1).max(64), fileId: z.string().min(1).max(64) }),
  );
  const sticker = await createSticker({
    workspaceId: ctx.workspace.id,
    user: ctx.user,
    name: body.name,
    fileId: body.fileId,
  });
  return json({ sticker }, { status: 201 });
});
