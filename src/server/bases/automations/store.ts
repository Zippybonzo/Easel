import {
  type AutomationDTO,
  type AutomationInput,
  type RunDTO,
  type Step,
  type Trigger,
  allStepIds,
  nestedDelay,
} from "@/bases/automations";
import { nextRunAt } from "@/bases/schedule";
import { badRequest, notFound } from "@/lib/errors";
import { newId, shortToken } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { localDelete } from "@/server/cache/local";
import { env } from "@/server/cf";
import { first, run } from "@/server/db/client";
import type { OpenBase } from "../registry";

export type AutomationRow = {
  id: string;
  name: string;
  enabled: number;
  trigger: string;
  steps: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  last_run_at: string | null;
  run_count: number;
  failure_streak: number;
  last_error: string | null;
  position: number;
};

const parse = <T>(raw: string | null | undefined, fallback: T): T => {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};

export function toDTO(row: AutomationRow, webhookToken?: string | null): AutomationDTO {
  return {
    id: row.id,
    name: row.name,
    enabled: !!row.enabled,
    trigger: parse<Trigger>(row.trigger, { type: "webhook" }),
    steps: parse<Step[]>(row.steps, []),
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastRunAt: row.last_run_at,
    runCount: Number(row.run_count ?? 0),
    failureStreak: Number(row.failure_streak ?? 0),
    lastError: row.last_error,
    webhookUrl: webhookToken ? `${env().APP_URL}/api/bases/hooks/${webhookToken}` : null,
  };
}

export const interestKey = (baseId: string) => `base-auto:${baseId}`;

export async function listAutomations(open: OpenBase): Promise<AutomationRow[]> {
  return open.store.all<AutomationRow>(
    `SELECT * FROM ${open.store.table("_automations")} ORDER BY position, created_at`,
  );
}

export async function getAutomation(open: OpenBase, id: string): Promise<AutomationRow> {
  const row = await open.store.first<AutomationRow>(
    `SELECT * FROM ${open.store.table("_automations")} WHERE id = ?`,
    [id],
  );
  if (!row) throw notFound("Automation not found");
  return row;
}

function validate(open: OpenBase, input: AutomationInput): void {
  const tables = new Set(open.schema.tables.map((t) => t.id));
  const trigger = input.trigger;
  if ("tableId" in trigger && !tables.has(trigger.tableId))
    throw badRequest("Pick a table for the trigger");
  if (
    trigger.type === "record_enters_view" &&
    !open.schema.views.some((v) => v.id === trigger.viewId)
  )
    throw badRequest("Pick a view for the trigger");
  if (trigger.type === "schedule" && !nextRunAt(trigger.schedule, new Date()))
    throw badRequest("That schedule never runs");
  if (nestedDelay(input.steps)) throw badRequest("Waits can only be top-level steps");
  const ids = allStepIds(input.steps);
  if (new Set(ids).size !== ids.length) throw badRequest("Step ids must be unique");
  if (ids.length > 60) throw badRequest("Too many steps");
  const check = (steps: Step[]) => {
    for (const s of steps) {
      if ("tableId" in s && !tables.has(s.tableId))
        throw badRequest(`Pick a table for "${s.name ?? s.type}"`);
      if (s.type === "branch") {
        for (const b of s.branches) check(b.steps);
        check(s.otherwise);
      }
      if (s.type === "repeat") check(s.steps);
    }
  };
  check(input.steps);
}

/** Keeps the main-DB indexes (schedule, webhook token) in step with the automation. */
async function syncRegistry(
  open: OpenBase,
  id: string,
  trigger: Trigger,
  enabled: boolean,
): Promise<void> {
  const { workspaceId } = open.base;
  if (trigger.type === "schedule" && enabled) {
    const next = nextRunAt(trigger.schedule, new Date());
    await run(
      `INSERT INTO base_schedules (id, workspace_id, base_id, kind, next_run_at, enabled) VALUES (?, ?, ?, 'automation', ?, 1)
       ON CONFLICT(id) DO UPDATE SET next_run_at = excluded.next_run_at, enabled = 1`,
      [id, workspaceId, open.base.id, next?.toISOString() ?? "9999-12-31T00:00:00.000Z"],
    );
  } else {
    await run("DELETE FROM base_schedules WHERE id = ? AND workspace_id = ?", [id, workspaceId]);
  }
  if (trigger.type === "webhook") {
    const existing = await first<{ token: string }>(
      "SELECT token FROM base_tokens WHERE base_id = ? AND kind = 'webhook' AND target_id = ? AND workspace_id = ?",
      [open.base.id, id, workspaceId],
    );
    if (!existing)
      await run(
        "INSERT INTO base_tokens (token, kind, workspace_id, base_id, target_id, created_at) VALUES (?, 'webhook', ?, ?, ?, ?)",
        [`wh_${shortToken(24)}`, workspaceId, open.base.id, id, nowIso()],
      );
  } else {
    await run(
      "DELETE FROM base_tokens WHERE base_id = ? AND kind = 'webhook' AND target_id = ? AND workspace_id = ?",
      [open.base.id, id, workspaceId],
    );
  }
}

export async function webhookToken(open: OpenBase, automationId: string): Promise<string | null> {
  const row = await first<{ token: string }>(
    "SELECT token FROM base_tokens WHERE base_id = ? AND kind = 'webhook' AND target_id = ? AND workspace_id = ?",
    [open.base.id, automationId, open.base.workspaceId],
  );
  return row?.token ?? null;
}

export async function regenerateWebhook(open: OpenBase, automationId: string): Promise<void> {
  await run(
    "UPDATE base_tokens SET token = ? WHERE base_id = ? AND kind = 'webhook' AND target_id = ? AND workspace_id = ?",
    [`wh_${shortToken(24)}`, open.base.id, automationId, open.base.workspaceId],
  );
}

export async function createAutomation(
  open: OpenBase,
  input: AutomationInput,
  userId: string,
): Promise<string> {
  validate(open, input);
  const id = newId();
  const now = nowIso();
  const position = Number(
    (
      await open.store.first<{ p: number }>(
        `SELECT MAX(position) AS p FROM ${open.store.table("_automations")}`,
      )
    )?.p ?? 0,
  );
  await open.store.run(
    `INSERT INTO ${open.store.table("_automations")} (id, name, enabled, trigger, steps, created_by, created_at, updated_at, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.name,
      input.enabled ? 1 : 0,
      JSON.stringify(input.trigger),
      JSON.stringify(input.steps),
      userId,
      now,
      now,
      position + 1,
    ],
  );
  await syncRegistry(open, id, input.trigger, !!input.enabled);
  localDelete(interestKey(open.base.id));
  return id;
}

export async function updateAutomation(
  open: OpenBase,
  id: string,
  patch: Partial<AutomationInput>,
): Promise<void> {
  const row = await getAutomation(open, id);
  const current = toDTO(row);
  const next: AutomationInput = {
    name: patch.name ?? current.name,
    enabled: patch.enabled ?? current.enabled,
    trigger: patch.trigger ?? current.trigger,
    steps: patch.steps ?? current.steps,
  };
  validate(open, next);
  await open.store.run(
    `UPDATE ${open.store.table("_automations")} SET name = ?, enabled = ?, trigger = ?, steps = ?, updated_at = ?, failure_streak = CASE WHEN ? = 1 AND enabled = 0 THEN 0 ELSE failure_streak END WHERE id = ?`,
    [
      next.name,
      next.enabled ? 1 : 0,
      JSON.stringify(next.trigger),
      JSON.stringify(next.steps),
      nowIso(),
      next.enabled ? 1 : 0,
      id,
    ],
  );
  await syncRegistry(open, id, next.trigger, !!next.enabled);
  localDelete(interestKey(open.base.id));
}

export async function deleteAutomation(open: OpenBase, id: string): Promise<void> {
  await getAutomation(open, id);
  await open.store.batch([
    { sql: `DELETE FROM ${open.store.table("_automations")} WHERE id = ?`, params: [id] },
    { sql: `DELETE FROM ${open.store.table("_runs")} WHERE automation_id = ?`, params: [id] },
  ]);
  await run("DELETE FROM base_schedules WHERE id = ? AND workspace_id = ?", [
    id,
    open.base.workspaceId,
  ]);
  await run(
    "DELETE FROM base_tokens WHERE target_id = ? AND kind = 'webhook' AND workspace_id = ?",
    [id, open.base.workspaceId],
  );
  localDelete(interestKey(open.base.id));
}

type RunRow = {
  id: string;
  automation_id: string;
  status: RunDTO["status"];
  test: number;
  trigger: string | null;
  log: string | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
  depth: number;
  attempt: number;
};

export const runToDTO = (r: RunRow): RunDTO => ({
  id: r.id,
  automationId: r.automation_id,
  status: r.status,
  test: !!r.test,
  trigger: parse(r.trigger, null),
  log: parse(r.log, []),
  error: r.error,
  startedAt: r.started_at,
  finishedAt: r.finished_at,
  durationMs: r.duration_ms,
  depth: Number(r.depth ?? 0),
  attempt: Number(r.attempt ?? 0),
});

export async function listRuns(
  open: OpenBase,
  automationId: string,
  limit = 50,
): Promise<RunDTO[]> {
  const rows = await open.store.all<RunRow>(
    `SELECT * FROM ${open.store.table("_runs")} WHERE automation_id = ? ORDER BY started_at DESC LIMIT ?`,
    [automationId, Math.min(limit, 200)],
  );
  return rows.map(runToDTO);
}

export async function getRun(open: OpenBase, runId: string): Promise<RunDTO | null> {
  const row = await open.store.first<RunRow>(
    `SELECT * FROM ${open.store.table("_runs")} WHERE id = ?`,
    [runId],
  );
  return row ? runToDTO(row) : null;
}
