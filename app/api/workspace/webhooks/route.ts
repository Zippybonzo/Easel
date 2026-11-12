import { json, parseBody, route } from "@/server/api/handler";
import { webhookEvents } from "@/server/db/schema";
import { createWebhook, listWebhooks, toWebhookDTO } from "@/server/integrations/webhooks";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";
import { z } from "zod";

export const GET = route(async () => {
  const ctx = await requireWorkspaceAdmin();
  return json({
    webhooks: (await listWebhooks(ctx.workspace.id)).map(toWebhookDTO),
    events: webhookEvents,
  });
});

export const POST = route(async (request) => {
  const ctx = await requireWorkspaceAdmin();
  const body = await parseBody(
    request,
    z.object({
      name: z.string().max(80).default(""),
      url: z.string().min(1).max(2000),
      events: z.array(z.enum(webhookEvents)).min(1),
    }),
  );
  const { row, secret } = await createWebhook({
    workspaceId: ctx.workspace.id,
    actorId: ctx.user.id,
    name: body.name ?? "",
    url: body.url,
    events: body.events,
  });
  return json({ webhook: toWebhookDTO(row), secret }, { status: 201 });
});
