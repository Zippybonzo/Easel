import type { Trigger } from "@/bases/automations";
import { nextRunAt } from "@/bases/schedule";
import { nowIso } from "@/lib/time";
import { all, run } from "@/server/db/client";
import { dispatchRun, dispatchSync } from "./automations/dispatch";
import { getAutomation } from "./automations/store";
import { getSync } from "./connectors/sync";
import { getBaseById, openBase } from "./registry";

/** Called by the hourly cron: queues every due scheduled automation and connector sync. */
export async function runDueBaseSchedules(now = new Date()): Promise<number> {
  const due = await all<{
    id: string;
    base_id: string;
    workspace_id: string;
    kind: "automation" | "sync";
  }>(
    `SELECT s.id, s.base_id, s.workspace_id, s.kind FROM base_schedules s
     JOIN workspace w ON w.id = s.workspace_id
     WHERE s.enabled = 1 AND s.next_run_at <= ? AND w.status = 'active' ORDER BY s.next_run_at LIMIT 200`,
    [now.toISOString()],
  );
  let queued = 0;
  for (const item of due) {
    try {
      const base = await getBaseById(item.base_id);
      if (!base || base.workspaceId !== item.workspace_id) {
        await run("UPDATE base_schedules SET enabled = 0 WHERE id = ?", [item.id]);
        continue;
      }
      // A base in the trash keeps its schedules but skips runs until it is restored.
      if (base.deletedAt) {
        await run("UPDATE base_schedules SET next_run_at = ? WHERE id = ?", [
          new Date(now.getTime() + 3_600_000).toISOString(),
          item.id,
        ]);
        continue;
      }
      const open = await openBase(base, "manage", null);
      let next: Date | null = null;
      if (item.kind === "automation") {
        const row = await getAutomation(open, item.id);
        const trigger = JSON.parse(row.trigger) as Trigger;
        if (!row.enabled || trigger.type !== "schedule") {
          await run("UPDATE base_schedules SET enabled = 0 WHERE id = ?", [item.id]);
          continue;
        }
        next = nextRunAt(trigger.schedule, now);
        await dispatchRun({
          baseId: base.id,
          automationId: row.id,
          trigger: { kind: "schedule", at: nowIso() },
          depth: 0,
        });
      } else {
        const sync = await getSync(open, item.id);
        next = sync.everyHours ? new Date(now.getTime() + sync.everyHours * 3_600_000) : null;
        await dispatchSync({ baseId: base.id, syncId: sync.id });
      }
      queued++;
      if (next)
        await run("UPDATE base_schedules SET next_run_at = ? WHERE id = ?", [
          next.toISOString(),
          item.id,
        ]);
      else await run("UPDATE base_schedules SET enabled = 0 WHERE id = ?", [item.id]);
    } catch (error) {
      console.error("base schedule", item.id, error);
      await run("UPDATE base_schedules SET next_run_at = ? WHERE id = ?", [
        new Date(now.getTime() + 3_600_000).toISOString(),
        item.id,
      ]);
    }
  }
  return queued;
}
