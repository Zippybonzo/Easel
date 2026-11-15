import {
  getPlatformAi,
  resolveAi,
  settingsInputSchema,
  updateWorkspaceAiSettings,
} from "@/server/ai/config";
import { monthSpendMicros } from "@/server/ai/usage";
import { json, parseBody, route } from "@/server/api/handler";
import { all } from "@/server/db/client";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";

async function view(ctx: Awaited<ReturnType<typeof requireWorkspaceAdmin>>) {
  const [ai, platform, spend, teamspaces] = await Promise.all([
    resolveAi(ctx.workspace.id, ctx.role),
    getPlatformAi(),
    monthSpendMicros(ctx.workspace.id),
    all<{ id: string; name: string; icon: string | null; access: string }>(
      "SELECT id, name, icon, access FROM teamspaces WHERE workspace_id = ? AND archived = 0 ORDER BY sort_index, name",
      [ctx.workspace.id],
    ),
  ]);
  return {
    reason: ai.reason,
    platformEnabled: platform.enabled,
    grant: ai.grant,
    settings: ai.settings,
    features: ai.features,
    spendMicros: spend,
    teamspaces,
  };
}

/** Workspace admins: the grant they were given, their settings, and this month's spend. */
export const GET = route(async () => json(await view(await requireWorkspaceAdmin())));

export const PATCH = route(async (request) => {
  const ctx = await requireWorkspaceAdmin();
  const input = await parseBody(request, settingsInputSchema);
  await updateWorkspaceAiSettings(ctx.workspace.id, ctx.user.id, input);
  return json(await view(ctx));
});
