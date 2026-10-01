import { badRequest } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { json, parseBody, route } from "@/server/api/handler";
import { workspaceWebhookUrl } from "@/server/auth/discord";
import { db } from "@/server/db/client";
import { workspace } from "@/server/db/schema";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";
import { getQuotas, invalidateWorkspace } from "@/server/tenancy/workspaces";
import { eq } from "drizzle-orm";
import { z } from "zod";

const WEBHOOK_PATTERN =
  /^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\/\d{5,25}\/[\w-]{20,200}$/;

const webhookHint = (url: string): string => `…/${url.slice(-4)}`;

export const GET = route(async () => {
  const ctx = await requireWorkspaceAdmin();
  const url = workspaceWebhookUrl(ctx.workspace);
  const quotas = await getQuotas(ctx.workspace.id);
  return json({
    configured: !!url,
    hint: url ? webhookHint(url) : null,
    guildLinked: !!ctx.workspace.discordGuildId,
    guildName: ctx.workspace.discordGuildName,
    slug: ctx.workspace.slug,
    quotas: {
      storageBytes: quotas.storageBytes,
      perFileBytes: quotas.perFileBytes,
      maxPages: quotas.maxPages,
      maxMembers: quotas.maxMembers,
      maxGuests: quotas.maxGuests,
      guestInvitesPerDay: quotas.guestInvitesPerDay,
      exportsPerDay: quotas.exportsPerDay,
      apiTokensPerUser: quotas.apiTokensPerUser,
    },
  });
});

export const PUT = route(async (request) => {
  const ctx = await requireWorkspaceAdmin();
  const { url } = await parseBody(request, z.object({ url: z.string().trim().max(400) }));
  if (!WEBHOOK_PATTERN.test(url)) throw badRequest("That is not a Discord webhook URL");
  await db()
    .update(workspace)
    .set({ discordWebhookUrl: url, updatedAt: nowIso() })
    .where(eq(workspace.id, ctx.workspace.id));
  invalidateWorkspace(ctx.workspace.id);
  return json({ configured: true, hint: webhookHint(url) });
});

export const DELETE = route(async () => {
  const ctx = await requireWorkspaceAdmin();
  await db()
    .update(workspace)
    .set({ discordWebhookUrl: null, updatedAt: nowIso() })
    .where(eq(workspace.id, ctx.workspace.id));
  invalidateWorkspace(ctx.workspace.id);
  return json({ configured: false });
});
