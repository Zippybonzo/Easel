import { rateLimited } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { json, route } from "@/server/api/handler";
import { deliverWebhook, getWebhook, toWebhookDTO } from "@/server/integrations/webhooks";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";

export const POST = route(async (_request, { params }) => {
  const { webhookId } = await params;
  const ctx = await requireWorkspaceAdmin();
  const limit = await rateLimit(`webhook:test:${ctx.workspace.id}`, 20, 600);
  if (!limit.ok) throw rateLimited("Too many test deliveries. Try again in a few minutes.");
  const hook = await getWebhook(ctx.workspace.id, webhookId);
  const result = await deliverWebhook(hook, {
    id: newId(),
    event: "ping",
    occurredAt: nowIso(),
    workspaceId: ctx.workspace.id,
    data: {
      message: "This is a test delivery from Easel.",
      workspace: { id: ctx.workspace.id, name: ctx.workspace.name },
      actor: { id: ctx.user.id },
    },
  });
  return json({ result, webhook: toWebhookDTO(await getWebhook(ctx.workspace.id, webhookId)) });
});
