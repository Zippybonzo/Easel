import {
  type AutomationDTO,
  FAILURES_BEFORE_DISABLE,
  MAX_DEPTH,
  MAX_REPEAT,
  MAX_RETRIES,
  RUNS_PER_HOUR,
  type Step,
  type StepLog,
} from "@/bases/automations";
import { isGroup } from "@/bases/filter-eval";
import {
  type Scope,
  evaluateConditions,
  renderTemplate,
  resolveTemplate,
  stringify,
} from "@/bases/template";
import type { FilterCondition, FilterGroup } from "@/bases/types";
import { AppError } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { workspaceWebhookUrl } from "@/server/auth/discord";
import { isDiscordWebhookUrl } from "@/server/automations/logic";
import { postDiscordWebhook } from "@/server/automations/run";
import { createNotification } from "@/server/db/queries/notifications";
import { compileFormula, runFormula } from "@/server/formulas";
import { getWorkspaceById, isUsable } from "@/server/tenancy/workspaces";
import { emitWrite } from "../events";
import { formulaToJson } from "../formula";
import { fetchPublic } from "../net";
import { createRecords, deleteWhere, getRecords, queryRecords, updateRecords } from "../records";
import { type OpenBase, getBaseById, openBase } from "../registry";
import { fieldsOf } from "../schema";
import { type BaseAutomationJob, type TriggerPayload, dispatchRun } from "./dispatch";
import { type Member, workspaceMembers } from "./people";
import { recordIdsOf, recordScope, toCell } from "./scope";
import { type AutomationRow, getAutomation, toDTO } from "./store";

const MAX_EXECUTED = 300;
const MAX_STATE = 256 * 1024;

class StepError extends Error {
  retryable: boolean;
  constructor(message: string, retryable = false) {
    super(message);
    this.retryable = retryable;
  }
}

class Paused extends Error {
  constructor(
    readonly resumeAt: number,
    readonly seconds: number,
  ) {
    super("paused");
  }
}

type RunState = {
  open: OpenBase;
  automation: AutomationDTO;
  scope: Scope;
  log: StepLog[];
  depth: number;
  executed: number;
  members: Member[];
  membersById: Map<string, Member>;
  test: boolean;
};

const clip = (value: unknown, max = 4000): unknown => {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? null);
  if (text && text.length > max) return `${text.slice(0, max)}…`;
  return value;
};

/** Filter values may contain tokens; resolve them against the run's scope. */
function resolveFilter(filter: FilterGroup | null, scope: Scope): FilterGroup | null {
  if (!filter) return null;
  return {
    op: filter.op,
    conditions: filter.conditions.map((c) =>
      isGroup(c)
        ? (resolveFilter(c, scope) as FilterGroup)
        : ({
            ...c,
            value:
              typeof c.value === "string" && c.value.includes("{{")
                ? resolveTemplate(c.value, scope)
                : c.value,
          } as FilterCondition),
    ),
  };
}

function cellsFrom(
  state: RunState,
  tableId: string,
  values: Record<string, string>,
): Record<string, unknown> {
  const fields = fieldsOf(state.open.schema, tableId);
  const cells: Record<string, unknown> = {};
  for (const [fieldId, template] of Object.entries(values)) {
    const field = fields.find((f) => f.id === fieldId);
    if (!field) continue;
    const raw = resolveTemplate(template, state.scope);
    const cell = toCell(field, raw, state.members);
    if (cell !== undefined) cells[fieldId] = cell;
  }
  return cells;
}

async function recordsScope(state: RunState, tableId: string, ids: number[]) {
  const records = await getRecords(state.open, tableId, ids);
  const fields = fieldsOf(state.open.schema, tableId);
  return records.map((r) => recordScope(fields, r, state.membersById));
}

async function substituteFormula(expression: string, scope: Scope): Promise<unknown> {
  const literal = expression.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, path: string) => {
    const v = resolveTemplate(`{{${path}}}`, scope);
    if (typeof v === "number" || typeof v === "boolean") return String(v);
    if (v === null || v === undefined) return '""';
    return JSON.stringify(stringify(v));
  });
  const compiled = compileFormula(literal, new Map());
  if (!compiled.ok) throw new StepError(`Expression error: ${compiled.error.message}`);
  const out = runFormula(compiled.compiled, { props: new Map(), pageId: "" });
  if (!out.ok) throw new StepError(`Expression error: ${out.error.message}`);
  return formulaToJson(out.value);
}

async function execute(state: RunState, step: Step, path: string): Promise<unknown> {
  const { open } = state;
  const write = { actorId: state.automation.createdBy };
  switch (step.type) {
    case "create_record": {
      const cells = cellsFrom(state, step.tableId, step.values);
      const [id] = await createRecords(open, step.tableId, [cells], write);
      await emitWrite(open, {
        tableId: step.tableId,
        kind: "created",
        ids: [id!],
        depth: state.depth + 1,
      });
      const [record] = await recordsScope(state, step.tableId, [id!]);
      return { input: cells, output: { id, record } };
    }
    case "update_record": {
      const ids = recordIdsOf(resolveTemplate(step.recordId, state.scope)).slice(0, 100);
      if (!ids.length) throw new StepError("No record to update");
      const cells = cellsFrom(state, step.tableId, step.values);
      const res = await updateRecords(
        open,
        step.tableId,
        ids.map((id) => ({ id, cells })),
        write,
      );
      await emitWrite(open, {
        tableId: step.tableId,
        kind: "updated",
        ids,
        fieldIds: res.fieldIds,
        depth: state.depth + 1,
      });
      return {
        input: { ids, cells },
        output: { ids, records: await recordsScope(state, step.tableId, ids) },
      };
    }
    case "delete_record": {
      const ids = recordIdsOf(resolveTemplate(step.recordId, state.scope)).slice(0, 100);
      if (!ids.length) throw new StepError("No record to delete");
      const count = await deleteWhere(open, { tableId: step.tableId, ids });
      await emitWrite(open, {
        tableId: step.tableId,
        kind: "deleted",
        ids,
        depth: state.depth + 1,
      });
      return { input: { ids }, output: { deleted: count } };
    }
    case "find_records": {
      const view = step.viewId ? open.schema.views.find((v) => v.id === step.viewId) : null;
      const filter = resolveFilter(step.filter, state.scope);
      const res = await queryRecords(open, {
        tableId: step.tableId,
        filter: view?.config.filter ?? null,
        extraFilter: filter,
        sorts: view?.config.sorts ?? [],
        limit: step.limit,
      });
      const fields = fieldsOf(open.schema, step.tableId);
      const records = res.records.map((r) => recordScope(fields, r, state.membersById));
      return {
        input: { filter },
        output: {
          records,
          count: res.total,
          first: records[0] ?? null,
          ids: records.map((r) => r.id),
        },
      };
    }
    case "discord": {
      const message = renderTemplate(step.message, state.scope).slice(0, 1900);
      if (!message.trim()) throw new StepError("The message is empty");
      let url: string | null = null;
      if (step.target === "custom") url = isDiscordWebhookUrl(step.url) ? step.url!.trim() : null;
      else {
        const ws = await getWorkspaceById(open.base.workspaceId);
        url = ws ? workspaceWebhookUrl(ws as never) : null;
      }
      if (!url) throw new StepError("No Discord webhook is set up for this step");
      try {
        await postDiscordWebhook(url, message);
      } catch (error) {
        throw new StepError((error as Error).message, true);
      }
      return { input: { message }, output: { sent: true } };
    }
    case "notify": {
      const message = renderTemplate(step.message, state.scope).slice(0, 500);
      const targets = new Set(step.userIds);
      if (step.recipients) {
        const raw = resolveTemplate(step.recipients, state.scope);
        for (const item of Array.isArray(raw) ? raw : String(raw ?? "").split(",")) {
          const text = String(item).trim().toLowerCase();
          const member = state.members.find(
            (m) =>
              m.id.toLowerCase() === text ||
              m.name.toLowerCase() === text ||
              m.username.toLowerCase() === text,
          );
          if (member) targets.add(member.id);
        }
      }
      const sent: string[] = [];
      for (const userId of [...targets].slice(0, 50)) {
        if (!state.membersById.has(userId)) continue;
        const id = await createNotification({
          userId,
          workspaceId: open.base.workspaceId,
          kind: "automation",
          actorId: null,
          payload: {
            snippet: message,
            automationId: state.automation.id,
            automationName: state.automation.name,
            baseId: open.base.id,
            baseName: open.base.name,
          },
        });
        if (id) sent.push(userId);
      }
      return { input: { message, recipients: [...targets] }, output: { notified: sent.length } };
    }
    case "http": {
      const url = renderTemplate(step.url, state.scope).trim();
      const headers: Record<string, string> = {};
      for (const h of step.headers)
        if (h.name.trim()) headers[h.name.trim()] = renderTemplate(h.value, state.scope);
      const body = step.body ? renderTemplate(step.body, state.scope) : undefined;
      if (body && !Object.keys(headers).some((k) => k.toLowerCase() === "content-type"))
        headers["content-type"] = /^\s*[[{]/.test(body) ? "application/json" : "text/plain";
      let res: Awaited<ReturnType<typeof fetchPublic>>;
      try {
        res = await fetchPublic(url, {
          method: step.method,
          headers,
          body,
          maxBytes: 256 * 1024,
          timeoutMs: 10_000,
        });
      } catch (error) {
        const message =
          error instanceof AppError ? error.message : `Request failed: ${(error as Error).message}`;
        throw new StepError(message, !(error instanceof AppError));
      }
      let parsed: unknown = res.text;
      if (res.contentType.includes("json"))
        try {
          parsed = JSON.parse(res.text);
        } catch {}
      if (res.status >= 400)
        throw new StepError(
          `The server answered ${res.status}`,
          res.status >= 500 || res.status === 429,
        );
      const redacted = Object.fromEntries(
        Object.entries(headers).map(([k, v]) => [k, /auth|token|key|secret/i.test(k) ? "•••" : v]),
      );
      return {
        input: { method: step.method, url, headers: redacted, body: clip(body, 2000) },
        output: { status: res.status, body: parsed, truncated: res.truncated },
      };
    }
    case "set_vars": {
      const vars = (state.scope.vars as Scope) ?? {};
      const out: Record<string, unknown> = {};
      for (const v of step.vars) {
        out[v.name] = await substituteFormula(v.expression, state.scope);
        vars[v.name] = out[v.name];
      }
      state.scope.vars = vars;
      return { input: step.vars, output: out };
    }
    case "branch": {
      let chosen = -1;
      for (let i = 0; i < step.branches.length; i++)
        if (evaluateConditions(step.branches[i]!.condition, state.scope)) {
          chosen = i;
          break;
        }
      const steps = chosen >= 0 ? step.branches[chosen]!.steps : step.otherwise;
      await runSteps(state, steps, `${path}/${chosen >= 0 ? `if${chosen}` : "else"}`);
      return { output: { branch: chosen >= 0 ? chosen : "otherwise" } };
    }
    case "repeat": {
      const raw = resolveTemplate(step.items, state.scope);
      const items = (
        Array.isArray(raw) ? raw : raw === null || raw === undefined || raw === "" ? [] : [raw]
      ).slice(0, MAX_REPEAT);
      for (let i = 0; i < items.length; i++) {
        state.scope.item = items[i];
        state.scope.index = i;
        await runSteps(state, step.steps, `${path}/${i}`);
      }
      state.scope.item = undefined;
      state.scope.index = undefined;
      return { input: { count: items.length }, output: { count: items.length } };
    }
    case "delay":
      throw new Paused(-1, step.seconds);
  }
}

async function runStep(state: RunState, step: Step, path: string): Promise<void> {
  if (++state.executed > MAX_EXECUTED) throw new StepError("This run executed too many steps");
  const started = Date.now();
  try {
    const res = (await execute(state, step, path)) as { input?: unknown; output?: unknown };
    const steps = (state.scope.steps as Scope) ?? {};
    steps[step.id] = res.output ?? null;
    state.scope.steps = steps;
    state.log.push({
      stepId: step.id,
      path,
      type: step.type,
      status: "ok",
      input: clip(res.input),
      output: clip(res.output),
      ms: Date.now() - started,
    });
  } catch (error) {
    if (error instanceof Paused) throw error;
    state.log.push({
      stepId: step.id,
      path,
      type: step.type,
      status: "error",
      error: (error as Error).message?.slice(0, 500) ?? "Failed",
      ms: Date.now() - started,
    });
    throw error;
  }
}

async function runSteps(state: RunState, steps: Step[], path: string): Promise<void> {
  for (const step of steps) await runStep(state, step, `${path}/${step.id}`);
}

async function triggerScope(
  open: OpenBase,
  trigger: TriggerPayload,
  membersById: Map<string, Member>,
): Promise<Scope> {
  if (trigger.kind === "record" || trigger.kind === "button" || trigger.kind === "form") {
    const [record] = await getRecords(open, trigger.tableId, [trigger.recordId]);
    if (!record) throw new StepError("The record that triggered this run no longer exists");
    const table = open.schema.tables.find((t) => t.id === trigger.tableId);
    return {
      record: recordScope(fieldsOf(open.schema, trigger.tableId), record, membersById),
      table: table?.name ?? "",
      actor:
        "actorId" in trigger && trigger.actorId
          ? (membersById.get(trigger.actorId)?.name ?? null)
          : null,
    };
  }
  if (trigger.kind === "webhook")
    return { body: trigger.body, query: trigger.query, received_at: trigger.receivedAt };
  return { at: trigger.at };
}

async function takeSlot(open: OpenBase, automationId: string): Promise<boolean> {
  const bucket = new Date().toISOString().slice(0, 13);
  const row = await open.store.first<{ n: number }>(
    `UPDATE ${open.store.table("_automations")} SET rate_count = CASE WHEN rate_bucket = ? THEN rate_count + 1 ELSE 1 END, rate_bucket = ? WHERE id = ? RETURNING rate_count AS n`,
    [bucket, bucket, automationId],
  );
  return Number(row?.n ?? 1) <= RUNS_PER_HOUR;
}

export type RunOptions = { test?: boolean; depth?: number; runId?: string; resumeAt?: number };

/** Executes an automation for one trigger and records the run. Returns the run id. */
export async function runAutomation(
  open: OpenBase,
  row: AutomationRow,
  trigger: TriggerPayload,
  options: RunOptions = {},
): Promise<string> {
  const automation = toDTO(row);
  const depth = options.depth ?? 0;
  const runs = open.store.table("_runs");
  const autos = open.store.table("_automations");
  const members = await workspaceMembers(open.base.workspaceId);
  const membersById = new Map(members.map((m) => [m.id, m]));
  const startedAt = Date.now();

  let runId = options.runId ?? newId();
  let scope: Scope;
  let log: StepLog[] = [];
  let attempt = 0;
  if (options.runId) {
    const existing = await open.store.first<{
      state: string | null;
      log: string | null;
      attempt: number;
    }>(`SELECT state, log, attempt FROM ${runs} WHERE id = ?`, [options.runId]);
    if (!existing?.state) return runId;
    scope = JSON.parse(existing.state);
    log = existing.log ? JSON.parse(existing.log) : [];
    attempt = Number(existing.attempt ?? 0);
    await open.store.run(`UPDATE ${runs} SET status = 'running' WHERE id = ?`, [runId]);
  } else {
    if (depth >= MAX_DEPTH) return runId;
    if (!options.test && !(await takeSlot(open, automation.id))) {
      await open.store.run(`UPDATE ${autos} SET last_error = ? WHERE id = ?`, [
        `Skipped runs: more than ${RUNS_PER_HOUR} in an hour`,
        automation.id,
      ]);
      return runId;
    }
    runId = newId();
    await open.store.run(
      `INSERT INTO ${runs} (id, automation_id, status, test, trigger, log, started_at, depth) VALUES (?, ?, 'running', ?, ?, '[]', ?, ?)`,
      [runId, automation.id, options.test ? 1 : 0, JSON.stringify(trigger), nowIso(), depth],
    );
    try {
      scope = {
        trigger: await triggerScope(open, trigger, membersById),
        steps: {},
        vars: {},
        now: nowIso(),
        base: open.base.name,
      };
    } catch (error) {
      scope = { trigger: {}, steps: {}, vars: {} };
      await finishRun(
        open,
        automation,
        runId,
        "error",
        log,
        (error as Error).message,
        startedAt,
        options.test,
      );
      return runId;
    }
  }

  const state: RunState = {
    open,
    automation,
    scope,
    log,
    depth,
    executed: 0,
    members,
    membersById,
    test: !!options.test,
  };
  const start = options.resumeAt ?? 0;
  for (let i = start; i < automation.steps.length; i++) {
    const step = automation.steps[i]!;
    try {
      await runStep(state, step, `/${step.id}`);
    } catch (error) {
      if (error instanceof Paused) {
        state.log.push({
          stepId: step.id,
          path: `/${step.id}`,
          type: "delay",
          status: "ok",
          output: { seconds: error.seconds },
          ms: 0,
        });
        await saveState(open, runId, state, "waiting", attempt);
        await dispatchRun(
          {
            baseId: open.base.id,
            automationId: automation.id,
            trigger,
            depth,
            runId,
            resumeAt: i + 1,
          },
          error.seconds,
        );
        return runId;
      }
      const retryable = error instanceof StepError && error.retryable && !options.test;
      if (retryable && attempt < MAX_RETRIES) {
        await saveState(open, runId, state, "waiting", attempt + 1);
        await dispatchRun(
          { baseId: open.base.id, automationId: automation.id, trigger, depth, runId, resumeAt: i },
          30 * 2 ** attempt,
        );
        return runId;
      }
      await finishRun(
        open,
        automation,
        runId,
        "error",
        state.log,
        (error as Error).message,
        startedAt,
        options.test,
      );
      return runId;
    }
  }
  await finishRun(open, automation, runId, "ok", state.log, null, startedAt, options.test);
  return runId;
}

async function saveState(
  open: OpenBase,
  runId: string,
  state: RunState,
  status: string,
  attempt: number,
) {
  let serialized = JSON.stringify(state.scope);
  if (serialized.length > MAX_STATE) serialized = JSON.stringify({ ...state.scope, steps: {} });
  await open.store.run(
    `UPDATE ${open.store.table("_runs")} SET status = ?, state = ?, log = ?, attempt = ? WHERE id = ?`,
    [status, serialized, JSON.stringify(state.log).slice(0, 500_000), attempt, runId],
  );
}

async function finishRun(
  open: OpenBase,
  automation: AutomationDTO,
  runId: string,
  status: "ok" | "error",
  log: StepLog[],
  error: string | null,
  startedAt: number,
  test?: boolean,
) {
  const runs = open.store.table("_runs");
  const autos = open.store.table("_automations");
  await open.store.run(
    `UPDATE ${runs} SET status = ?, log = ?, error = ?, state = NULL, finished_at = ?, duration_ms = ? WHERE id = ?`,
    [
      status,
      JSON.stringify(log).slice(0, 500_000),
      error?.slice(0, 1000) ?? null,
      nowIso(),
      Date.now() - startedAt,
      runId,
    ],
  );
  if (test) return;
  const row = await open.store.first<{ streak: number }>(
    `UPDATE ${autos} SET last_run_at = ?, run_count = run_count + 1, last_error = ?, failure_streak = CASE WHEN ? = 'ok' THEN 0 ELSE failure_streak + 1 END WHERE id = ? RETURNING failure_streak AS streak`,
    [nowIso(), error?.slice(0, 300) ?? null, status, automation.id],
  );
  // Keep the log bounded: the last 200 runs per automation.
  await open.store.run(
    `DELETE FROM ${runs} WHERE automation_id = ? AND id NOT IN (SELECT id FROM ${runs} WHERE automation_id = ? ORDER BY started_at DESC LIMIT 200)`,
    [automation.id, automation.id],
  );
  if (status === "error" && Number(row?.streak ?? 0) >= FAILURES_BEFORE_DISABLE) {
    await open.store.run(`UPDATE ${autos} SET enabled = 0 WHERE id = ?`, [automation.id]);
    const { localDelete } = await import("@/server/cache/local");
    const { interestKey } = await import("./store");
    localDelete(interestKey(open.base.id));
    await createNotification({
      userId: automation.createdBy,
      workspaceId: open.base.workspaceId,
      kind: "automation",
      actorId: null,
      payload: {
        snippet:
          `"${automation.name}" in ${open.base.name} was turned off after ${FAILURES_BEFORE_DISABLE} failed runs in a row: ${error ?? ""}`.slice(
            0,
            500,
          ),
        automationId: automation.id,
        automationName: automation.name,
        baseId: open.base.id,
      },
    }).catch(() => null);
  }
}

export async function handleBaseAutomationJob(job: BaseAutomationJob): Promise<void> {
  const base = await getBaseById(job.baseId);
  if (!base || base.deletedAt) return;
  const workspace = await getWorkspaceById(base.workspaceId);
  if (!workspace || !isUsable(workspace)) return;
  const open = await openBase(base, "manage", null);
  let row: AutomationRow;
  try {
    row = await getAutomation(open, job.automationId);
  } catch {
    return;
  }
  if (!row.enabled) return;
  open.userId = row.created_by;
  await runAutomation(open, row, job.trigger, {
    depth: job.depth,
    runId: job.runId,
    resumeAt: job.resumeAt,
  });
}
