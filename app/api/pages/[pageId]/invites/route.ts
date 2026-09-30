import { json, parseBody, route } from "@/server/api/handler";
import { createInvite, listInvites, requireInviteManager } from "@/server/tenancy/invites";
import { z } from "zod";

export const GET = route(async (_request, { params }) => {
  const { pageId } = await params;
  const ctx = await requireInviteManager(pageId);
  return json({ invites: await listInvites(ctx.workspace.id, pageId) });
});

export const POST = route(async (request, { params }) => {
  const { pageId } = await params;
  const ctx = await requireInviteManager(pageId);
  const body = await parseBody(
    request,
    z.object({
      role: z.enum(["view", "comment", "edit"]),
      maxUses: z.number().int().min(1).max(50).default(1),
      expiresInDays: z.number().int().min(1).max(30).default(7),
      targetDiscordId: z
        .string()
        .regex(/^\d{5,25}$/)
        .nullish(),
    }),
  );
  return json(
    await createInvite(ctx, pageId, {
      ...body,
      maxUses: body.maxUses ?? 1,
      expiresInDays: body.expiresInDays ?? 7,
    }),
    { status: 201 },
  );
});
