import { all, raw, run } from "../db/client";
import { enqueue } from "../queue/producer";
import { nextRunFor } from "./logic";
import { specOf } from "./store";

const EARLY_MS = 5 * 60_000;
const BATCH = 200;

export async function runDueAutomations(now = new Date()): Promise<number> {
  const due = await all<{
    id: string;
    workspace_id: string;
    database_id: string;
    trigger_json: string;
    next_run_at: string;
  }>(
    `SELECT a.id, a.workspace_id, a.database_id, a.trigger_json, a.next_run_at
     FROM database_automations a
     JOIN workspace w ON w.id = a.workspace_id
     WHERE a.enabled = 1 AND a.next_run_at IS NOT NULL AND a.next_run_at <= ? AND w.status = 'active'
     ORDER BY a.next_run_at LIMIT ${BATCH}`,
    [new Date(now.getTime() + EARLY_MS).toISOString()],
  );

  let started = 0;
  for (const automation of due) {
    const scheduledFor = new Date(automation.next_run_at).getTime();
    const from = new Date(Math.max(now.getTime(), scheduledFor) + 60_000);
    const next = nextRunFor(specOf(automation).triggers, from);
    const claimed = await raw()
      .prepare(
        "UPDATE database_automations SET next_run_at = ? WHERE id = ? AND workspace_id = ? AND next_run_at = ?",
      )
      .bind(next, automation.id, automation.workspace_id, automation.next_run_at)
      .run();
    if (!claimed.meta?.changes) continue;
    await enqueue({
      type: "automation",
      databaseId: automation.database_id,
      automationId: automation.id,
      event: "schedule",
      depth: 0,
      signature: automation.next_run_at,
    });
    started++;
  }

  const cutoff = new Date(now.getTime() - 3 * 3_600_000).toISOString().slice(0, 13);
  await run("DELETE FROM automation_rate WHERE bucket < ?", [cutoff]);
  return started;
}
