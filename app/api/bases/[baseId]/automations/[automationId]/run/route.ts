import type { Trigger } from "@/bases/automations";
import { badRequest, rateLimited } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { json, route } from "@/server/api/handler";
import { runAutomation } from "@/server/bases/automations/run";
import { getAutomation, getRun } from "@/server/bases/automations/store";
import { requireBase } from "@/server/bases/registry";
import { rateLimit } from "@/server/rate-limit";

/**
 * Runs a scheduled or webhook automation now, from an interface button. Anyone who can edit
 * records may press it; record-triggered automations only run from their own triggers.
 */
export const POST = route(async (_request, { params }) => {
  const { baseId, automationId } = await params;
  const open = await requireBase(baseId, "edit");
  if (!(await rateLimit(`base-run:${open.userId}`, 30, 60)).ok) throw rateLimited();
  const row = await getAutomation(open, automationId);
  if (!row.enabled) throw badRequest("That automation is turned off");
  const trigger = JSON.parse(row.trigger) as Trigger;
  if (trigger.type !== "schedule" && trigger.type !== "webhook")
    throw badRequest("Only scheduled and webhook automations can be run from a button");
  const runId = await runAutomation(
    open,
    row,
    trigger.type === "webhook"
      ? { kind: "webhook", body: { source: "interface" }, query: {}, receivedAt: nowIso() }
      : { kind: "schedule", at: nowIso() },
  );
  const run = await getRun(open, runId);
  return json({ status: run?.status ?? "ok", error: run?.error ?? null });
});
