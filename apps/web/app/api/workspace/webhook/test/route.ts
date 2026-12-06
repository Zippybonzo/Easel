import { badRequest } from "@/lib/errors";
import { json, route } from "@/server/api/handler";
import { sendDiscordWebhook, workspaceWebhookUrl } from "@/server/auth/discord";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";

export const POST = route(async () => {
  const ctx = await requireWorkspaceAdmin();
  const url = workspaceWebhookUrl(ctx.workspace);
  if (!url) throw badRequest("No webhook is configured");
  const ok = await sendDiscordWebhook(
    url,
    `Test message from ${ctx.workspace.name} on Easel. Form notifications will appear here.`,
  ).catch(() => false);
  return json({ ok });
});
