import { requireAi } from "@/server/ai/config";
import {
  SKILL_TEMPLATES,
  type SkillInput,
  createSkill,
  listSkills,
  skillInputSchema,
} from "@/server/ai/skills";
import { json, parseBody, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/** Skills the caller can use (their own and the workspace's shared ones), plus templates. */
export const GET = route(async () => {
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "agent");
  return json({
    skills: await listSkills(ai, ctx.user.id),
    templates: SKILL_TEMPLATES,
    canShare: ai.canBuild,
  });
});

export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "agent");
  // Parsed, so the defaults (no description, not shared) are filled in.
  const input = (await parseBody(request, skillInputSchema)) as SkillInput;
  return json({ skill: await createSkill(ai, ctx.user.id, input) }, { status: 201 });
});
