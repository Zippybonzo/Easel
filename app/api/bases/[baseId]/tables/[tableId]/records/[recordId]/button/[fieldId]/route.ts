import { badRequest, notFound } from "@/lib/errors";
import { rateLimited } from "@/lib/errors";
import { json, route } from "@/server/api/handler";
import { runAutomation } from "@/server/bases/automations/run";
import { getAutomation } from "@/server/bases/automations/store";
import { getRecords } from "@/server/bases/records";
import { requireBase } from "@/server/bases/registry";
import { requireField } from "@/server/bases/structure";
import { zRecordId } from "@/server/bases/zod";
import { rateLimit } from "@/server/rate-limit";

/** Pressing a button field runs its automation for that record, right away. */
export const POST = route(async (_request, { params }) => {
  const { baseId, tableId, recordId, fieldId } = await params;
  const open = await requireBase(baseId, "edit");
  const field = requireField(open, fieldId, tableId);
  if (field.type !== "button") throw badRequest("That field is not a button");
  if (!field.config.automationId) throw badRequest("This button has no automation yet");
  const id = zRecordId.parse(recordId);
  const [record] = await getRecords(open, tableId, [id]);
  if (!record) throw notFound("Record not found");
  if (!(await rateLimit(`base-button:${open.userId}`, 60, 60)).ok) throw rateLimited();
  const row = await getAutomation(open, field.config.automationId);
  if (!row.enabled) throw badRequest("The automation behind this button is turned off");
  const trigger = JSON.parse(row.trigger) as { type: string };
  if (trigger.type !== "button") throw badRequest("That automation is not started by a button");
  const runId = await runAutomation(open, row, {
    kind: "button",
    tableId,
    recordId: id,
    actorId: open.userId,
  });
  return json({ runId });
});
