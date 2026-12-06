import { json, parseBody, route } from "@/server/api/handler";
import { webhookEvents } from "@/server/db/schema";
import { deleteWebhook, toWebhookDTO, updateWebhook } from "@/server/integrations/webhooks";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";
import { z } from "zod";

export const PATCH = route(async (request, { params }) => {
  const { webhookId } = await params;
  const ctx = await requireWorkspaceAdmin();
  const body = await parseBody(
    request,
    z
      .object({
        name: z.string().max(80).optional(),
        url: z.string().min(1).max(2000).optional(),
        events: z.array(z.enum(webhookEvents)).min(1).optional(),
        enabled: z.boolean().optional(),
        rollSecret: z.boolean().optional(),
      })
      .strict(),
  );
  const { row, secret } = await updateWebhook(ctx.workspace.id, webhookId, body);
  return json({ webhook: toWebhookDTO(row), secret });
});

export const DELETE = route(async (_request, { params }) => {
  const { webhookId } = await params;
  const ctx = await requireWorkspaceAdmin();
  await deleteWebhook(ctx.workspace.id, webhookId);
  return json({ ok: true });
});
