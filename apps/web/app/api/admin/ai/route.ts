import { AppError } from "@/lib/errors";
import { requestIpHash } from "@/server/admin/ip";
import { listWorkspaceAi } from "@/server/ai/admin";
import { catalogModels } from "@/server/ai/catalog";
import { getPlatformAi, platformAiSchema, setPlatformAi } from "@/server/ai/config";
import { keyStatus } from "@/server/ai/openrouter";
import { json, parseBody, route } from "@/server/api/handler";
import { requirePlatformAdmin } from "@/server/tenancy/platform";

/** The console's AI overview: does the provider key work, platform settings, every workspace. */
export const GET = route(async (request) => {
  await requirePlatformAdmin();
  // `?only=key` lets the page show its tables at once and check the key (a network call) after.
  if (new URL(request.url).searchParams.get("only") === "key")
    return json({ key: await keyStatus() });
  const [key, platform, workspaces] = await Promise.all([
    keyStatus(),
    getPlatformAi(),
    listWorkspaceAi(),
  ]);
  // `keyStatus` reports whether a key exists and what OpenRouter says about it. The key itself
  // is never read into a response.
  return json({ key, platform, workspaces });
});

export const PUT = route(async (request) => {
  const admin = await requirePlatformAdmin();
  const patch = await parseBody(request, platformAiSchema.partial().strict());
  const current = await getPlatformAi();
  const next = { ...current, ...patch };
  if (patch.defaultModelIds?.length) {
    const ids = [...new Set(patch.defaultModelIds)];
    const found = await catalogModels(ids);
    if (found.length !== ids.length) {
      const missing = ids.filter((id) => !found.some((m) => m.id === id));
      throw new AppError("bad_request", `Not in the OpenRouter catalog: ${missing.join(", ")}`);
    }
    next.defaultModelIds = ids;
  }
  return json({ platform: await setPlatformAi(admin, next, await requestIpHash()) });
});
