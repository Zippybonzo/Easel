import { requestIpHash } from "@/server/admin/ip";
import { json, parseBody, route } from "@/server/api/handler";
import { createExperiment, listExperiments } from "@/server/flags/experiments";
import { experimentBody } from "@/server/flags/schemas";
import { requireAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

export const GET = route(async () => {
  await requireAdmin("experiments.read");
  return json({ experiments: await listExperiments() });
});

export const POST = route(async (request) => {
  const admin = await requireAdmin("experiments.write");
  const { key, ...input } = await parseBody(
    request,
    experimentBody.extend({ key: z.string().min(1) }),
  );
  return json({ experiment: await createExperiment(admin, key, input, await requestIpHash()) });
});
