import { requestIpHash } from "@/server/admin/ip";
import { json, parseBody, route } from "@/server/api/handler";
import {
  deleteDraftExperiment,
  experimentResults,
  getExperiment,
  transitionExperiment,
  updateExperiment,
} from "@/server/flags/experiments";
import { experimentBody } from "@/server/flags/schemas";
import { requireAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

export const GET = route(async (_request, context) => {
  await requireAdmin("experiments.read");
  const { id } = await context.params;
  const experiment = await getExperiment(id);
  return json({ experiment, results: await experimentResults(experiment) });
});

export const PATCH = route(async (request, context) => {
  const admin = await requireAdmin("experiments.write");
  const { id } = await context.params;
  const input = await parseBody(request, experimentBody.partial());
  return json({ experiment: await updateExperiment(admin, id, input, await requestIpHash()) });
});

/** Start, pause, resume or conclude. */
export const POST = route(async (request, context) => {
  const admin = await requireAdmin("experiments.write");
  const { id } = await context.params;
  const body = await parseBody(
    request,
    z.object({
      action: z.enum(["start", "pause", "resume", "conclude"]),
      winner: z.string().max(32).nullable().optional(),
      reason: z.string().trim().max(500).optional(),
    }),
  );
  const action =
    body.action === "conclude"
      ? ({ type: "conclude", winner: body.winner ?? null } as const)
      : ({ type: body.action } as const);
  return json({
    experiment: await transitionExperiment(
      admin,
      id,
      action,
      body.reason || null,
      await requestIpHash(),
    ),
  });
});

export const DELETE = route(async (_request, context) => {
  const admin = await requireAdmin("experiments.write");
  const { id } = await context.params;
  await deleteDraftExperiment(admin, id, await requestIpHash());
  return json({ ok: true });
});
