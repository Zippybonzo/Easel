import { json, parseBody, route } from "@/server/api/handler";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";
import { createJoinLink, listJoinLinks } from "@/server/tenancy/join-links";
import { z } from "zod";

const createSchema = z.object({
  expiresInDays: z.number().int().min(1).max(365).nullish(),
  maxUses: z.number().int().min(1).max(1000).nullish(),
});

export const GET = route(async () => {
  const ctx = await requireWorkspaceAdmin();
  return json({
    links: await listJoinLinks(ctx.workspace.id),
    discordLinked: !!ctx.workspace.discordGuildId,
  });
});

export const POST = route(async (request) => {
  const ctx = await requireWorkspaceAdmin();
  const body = await parseBody(request, createSchema);
  const link = await createJoinLink(ctx, {
    expiresInDays: body.expiresInDays ?? null,
    maxUses: body.maxUses ?? null,
  });
  return json({ link }, { status: 201 });
});
