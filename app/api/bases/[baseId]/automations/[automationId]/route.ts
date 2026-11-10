import { zAutomationInput } from "@/bases/automations";
import { json, route } from "@/server/api/handler";
import {
  deleteAutomation,
  getAutomation,
  regenerateWebhook,
  toDTO,
  updateAutomation,
  webhookToken,
} from "@/server/bases/automations/store";
import { requireBase } from "@/server/bases/registry";
import { readBody } from "@/server/bases/zod";
import { z } from "zod";

export const GET = route(async (_request, { params }) => {
  const { baseId, automationId } = await params;
  const open = await requireBase(baseId, "read");
  const row = await getAutomation(open, automationId);
  return json({
    automation: toDTO(row, open.access === "manage" ? await webhookToken(open, row.id) : null),
  });
});

export const PATCH = route(async (request, { params }) => {
  const { baseId, automationId } = await params;
  const open = await requireBase(baseId, "manage");
  const input = await readBody(
    request,
    zAutomationInput.partial().extend({ regenerateWebhook: z.boolean().optional() }),
  );
  const { regenerateWebhook: regenerate, ...patch } = input;
  await updateAutomation(open, automationId, patch);
  if (regenerate) await regenerateWebhook(open, automationId);
  const row = await getAutomation(open, automationId);
  return json({ automation: toDTO(row, await webhookToken(open, row.id)) });
});

export const DELETE = route(async (_request, { params }) => {
  const { baseId, automationId } = await params;
  const open = await requireBase(baseId, "manage");
  await deleteAutomation(open, automationId);
  return new Response(null, { status: 204 });
});
