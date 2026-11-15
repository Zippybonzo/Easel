import { listWatchers } from "@/server/ai/agents/watchers";
import { requireAi } from "@/server/ai/config";
import { json, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/** The personal watchers this person has set up: what each watches and when it last looked. */
export const GET = route(async () => {
  const ctx = await requireWorkspaceContext();
  await requireAi(ctx, "customAgents");
  return json({ watches: await listWatchers(ctx) });
});
