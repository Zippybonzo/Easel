import { requireAi } from "@/server/ai/config";
import { deleteSkill, getSkill, skillInputSchema, updateSkill } from "@/server/ai/skills";
import { json, parseBody, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";

export const GET = route(async (_request, { params }) => {
  const { skillId } = await params;
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "agent");
  return json({ skill: await getSkill(ai, ctx.user.id, skillId) });
});

export const PATCH = route(async (request, { params }) => {
  const { skillId } = await params;
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "agent");
  const input = await parseBody(request, skillInputSchema.partial());
  return json({ skill: await updateSkill(ai, ctx.user.id, skillId, input) });
});

export const DELETE = route(async (_request, { params }) => {
  const { skillId } = await params;
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "agent");
  await deleteSkill(ai, ctx.user.id, skillId);
  return json({ ok: true });
});
