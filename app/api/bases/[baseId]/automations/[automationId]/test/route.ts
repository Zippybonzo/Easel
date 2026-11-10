import type { Trigger } from "@/bases/automations";
import { badRequest } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { json, route } from "@/server/api/handler";
import type { TriggerPayload } from "@/server/bases/automations/dispatch";
import { runAutomation } from "@/server/bases/automations/run";
import { getAutomation, getRun } from "@/server/bases/automations/store";
import { tableName } from "@/server/bases/ident";
import { requireBase } from "@/server/bases/registry";
import { readBody } from "@/server/bases/zod";
import { z } from "zod";

/**
 * Runs the automation now, for real, against a chosen sample record (or the newest one), and
 * returns the run with each step's input and output for the inspector.
 */
export const POST = route(async (request, { params }) => {
  const { baseId, automationId } = await params;
  const open = await requireBase(baseId, "manage");
  const input = await readBody(
    request,
    z.object({ recordId: z.number().int().positive().optional(), body: z.any().optional() }),
  );
  const row = await getAutomation(open, automationId);
  const trigger = JSON.parse(row.trigger) as Trigger;
  let payload: TriggerPayload;
  if ("tableId" in trigger || trigger.type === "form_submitted") {
    const tableId =
      "tableId" in trigger
        ? trigger.tableId
        : (
            await open.store.first<{ table_id: string }>(
              `SELECT table_id FROM ${open.store.table("_forms")} WHERE id = ?`,
              [trigger.formId],
            )
          )?.table_id;
    if (!tableId) throw badRequest("The trigger's form or table no longer exists");
    const recordId =
      input.recordId ??
      (
        await open.store.first<{ id: number }>(
          `SELECT MAX("id") AS id FROM ${open.store.table(tableName(tableId))}`,
        )
      )?.id;
    if (!recordId) throw badRequest("Add a record to the table to test with");
    payload =
      trigger.type === "button"
        ? { kind: "button", tableId, recordId: Number(recordId), actorId: open.userId }
        : { kind: "record", tableId, recordId: Number(recordId), actorId: open.userId };
  } else if (trigger.type === "webhook")
    payload = {
      kind: "webhook",
      body: input.body ?? { example: true },
      query: {},
      receivedAt: nowIso(),
    };
  else payload = { kind: "schedule", at: nowIso() };
  const runId = await runAutomation(open, row, payload, { test: true });
  return json({ run: await getRun(open, runId) });
});
