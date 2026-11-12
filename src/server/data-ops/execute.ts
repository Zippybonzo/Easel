import type { LookupCtx } from "@/database/properties/registry.types";
import type { FilterGroup, PropertyDTO } from "@/database/types";
import { badRequest, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import type { SessionUser } from "../auth/session";
import { all, first, raw, run } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { propertyMap } from "../db/queries/database";
import { inSameWorkspace, lookupContext, workspaceOfPage } from "../db/queries/lookup";
import { archivePage } from "../db/queries/pages";
import { type BulkCell, bulkWriteRows } from "../db/queries/row-bulk";
import { requireLinkedValues } from "../db/queries/row-writes";
import { queryRows } from "../db/queries/rows";
import { sessionUserById } from "../files";
import { requirePermission } from "../permissions";
import { enqueue } from "../queue/producer";
import { type Plan, type Side, checkSpec, planOperation, previewOf } from "./engine";
import {
  MAX_OPERATION_ROWS,
  type OperationSpec,
  type PreviewResult,
  type RunDTO,
  type RunStatus,
} from "./spec";

export const STEP_CELLS = 400;
export const CREATE_CHUNK = 200;
const REVERT_CELLS = 400;
const CELL_ROWS_PER_STATEMENT = 14;
const CREATED_ROW = "*";

export type Prepared = {
  spec: OperationSpec;
  workspaceId: string;
  targetProps: Map<string, PropertyDTO>;
  sourceProps: Map<string, PropertyDTO> | null;
};

async function requireDatabase(databaseId: string): Promise<void> {
  const page = await first<{ kind: string; archived: number }>(
    "SELECT kind, archived FROM pages WHERE id = ?",
    [databaseId],
  );
  if (page?.kind !== "database" || page.archived) throw notFound("This database does not exist");
}

/** Checks the actor may run the spec and that it fits both databases as they are now. */
export async function prepareOperation(user: SessionUser, spec: OperationSpec): Promise<Prepared> {
  await requirePermission(user, spec.databaseId, "edit");
  await requireDatabase(spec.databaseId);
  const workspaceId = await workspaceOfPage(spec.databaseId);
  if (!workspaceId) throw notFound("This database does not exist");
  let sourceProps: Map<string, PropertyDTO> | null = null;
  if (spec.source) {
    await requirePermission(
      user,
      spec.source.databaseId,
      spec.source.createMissing ? "edit" : "view",
    );
    await requireDatabase(spec.source.databaseId);
    if (!(await inSameWorkspace(spec.databaseId, spec.source.databaseId)))
      throw badRequest("You can only match against a database in the same workspace");
    sourceProps = await propertyMap(spec.source.databaseId);
  }
  const targetProps = await propertyMap(spec.databaseId);
  const errors = checkSpec(spec, targetProps, sourceProps);
  if (errors.length) throw badRequest(errors[0]!, { errors });
  return { spec, workspaceId, targetProps, sourceProps };
}

async function loadSide(
  user: SessionUser,
  databaseId: string,
  props: Map<string, PropertyDTO>,
  filter: FilterGroup | null,
  pageIds?: string[],
): Promise<{ side: Side; total: number }> {
  const result = await queryRows({
    databaseId,
    filter: filter?.conditions?.length ? filter : null,
    limit: MAX_OPERATION_ROWS,
    includeAggregations: false,
    userId: user.id,
    viewer: user,
    properties: props,
    pageIds,
  });
  const values = new Map(result.rows.map((r) => [r.id, r.values as Record<string, unknown>]));
  const lookup: LookupCtx = await lookupContext(values, props, user);
  return {
    side: { databaseId, props, rows: result.rows, lookup },
    total: result.total ?? result.rows.length,
  };
}

async function planFor(
  user: SessionUser,
  prepared: Prepared,
  pageIds?: string[],
): Promise<{ plan: Plan; target: Side; source: Side | null }> {
  const { spec } = prepared;
  const [target, source] = await Promise.all([
    loadSide(user, spec.databaseId, prepared.targetProps, spec.filter, pageIds),
    spec.source && prepared.sourceProps
      ? loadSide(user, spec.source.databaseId, prepared.sourceProps, spec.source.filter)
      : Promise.resolve(null),
  ]);
  if (source) {
    const users = new Map([
      ...(target.side.lookup.users ?? []),
      ...(source.side.lookup.users ?? []),
    ]);
    target.side.lookup = { ...target.side.lookup, users };
  }
  const plan = planOperation({ spec, target: target.side, source: source?.side ?? null });
  const capped = [target, source].some((s) => s && s.total > s.side.rows.length);
  if (capped)
    plan.warnings.unshift(
      `Only the first ${MAX_OPERATION_ROWS.toLocaleString("en-GB")} rows of each database are included. Add a filter to narrow it down.`,
    );
  return { plan, target: target.side, source: source?.side ?? null };
}

export async function previewOperation(
  user: SessionUser,
  spec: OperationSpec,
): Promise<PreviewResult> {
  const prepared = await prepareOperation(user, spec);
  const { plan, target, source } = await planFor(user, prepared);
  return previewOf(plan, target, source, spec);
}

type RunRecord = {
  id: string;
  workspace_id: string;
  database_id: string;
  operation_id: string | null;
  spec_json: string;
  status: RunStatus;
  total: number;
  processed: number;
  rows_changed: number;
  cells_changed: number;
  created_count: number;
  cursor: string | null;
  error: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
};

const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

export function runSummary(
  r: Pick<RunRecord, "status" | "rows_changed" | "created_count">,
): string {
  const parts = [`Updated ${plural(r.rows_changed, "row", "rows")}`];
  if (r.created_count) parts.push(`created ${plural(r.created_count, "row", "rows")}`);
  const text = parts.join(", ");
  return r.status === "reverted" ? `${text} (undone)` : text;
}

export const runDTO = (r: RunRecord): RunDTO => ({
  id: r.id,
  databaseId: r.database_id,
  operationId: r.operation_id,
  status: r.status,
  total: r.total,
  processed: r.processed,
  rowsChanged: r.rows_changed,
  cellsChanged: r.cells_changed,
  created: r.created_count,
  error: r.error,
  createdBy: r.created_by,
  createdAt: r.created_at,
  finishedAt: r.finished_at,
  summary: runSummary(r),
});

export async function getRun(
  runId: string,
  databaseId: string,
  workspaceId: string,
): Promise<RunRecord | null> {
  return first<RunRecord>(
    "SELECT * FROM data_operation_runs WHERE id = ? AND database_id = ? AND workspace_id = ?",
    [runId, databaseId, workspaceId],
  );
}

export async function listRuns(databaseId: string, workspaceId: string): Promise<RunDTO[]> {
  const rows = await all<RunRecord>(
    "SELECT * FROM data_operation_runs WHERE database_id = ? AND workspace_id = ? ORDER BY created_at DESC LIMIT 10",
    [databaseId, workspaceId],
  );
  return rows.map(runDTO);
}

export async function startRun(
  user: SessionUser,
  spec: OperationSpec,
  operationId: string | null = null,
): Promise<RunDTO> {
  const prepared = await prepareOperation(user, spec);
  const id = newId();
  const now = nowIso();
  await run(
    `INSERT INTO data_operation_runs (id, workspace_id, database_id, operation_id, spec_json, status, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'running', ?, ?, ?)`,
    [
      id,
      prepared.workspaceId,
      spec.databaseId,
      operationId,
      JSON.stringify(spec),
      user.id,
      now,
      now,
    ],
  );
  if (operationId)
    await run("UPDATE data_operations SET last_run_at = ? WHERE id = ? AND workspace_id = ?", [
      now,
      operationId,
      prepared.workspaceId,
    ]);
  const record = (await getRun(id, spec.databaseId, prepared.workspaceId))!;
  return stepRun(user, record, prepared);
}

async function finishRun(record: RunRecord, status: RunStatus, error: string | null) {
  const now = nowIso();
  await run(
    "UPDATE data_operation_runs SET status = ?, error = ?, finished_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
    [status, error ? error.slice(0, 300) : null, now, now, record.id, record.workspace_id],
  );
}

function linkedGroups(cells: BulkCell[]): Map<string, { ids: Set<string>; pages: Set<string> }> {
  const out = new Map<string, { ids: Set<string>; pages: Set<string> }>();
  for (const cell of cells) {
    if (!Array.isArray(cell.value)) continue;
    const entry = out.get(cell.propertyId) ?? { ids: new Set(), pages: new Set() };
    for (const id of cell.value) if (typeof id === "string") entry.ids.add(id);
    entry.pages.add(cell.pageId);
    out.set(cell.propertyId, entry);
  }
  return out;
}

async function recordCells(
  runId: string,
  rows: {
    pageId: string;
    propertyId: string;
    databaseId: string;
    before: unknown;
    after: unknown;
  }[],
) {
  if (!rows.length) return;
  const d1 = raw();
  const stmts = chunked(rows, CELL_ROWS_PER_STATEMENT).map((slice) =>
    d1
      .prepare(
        `INSERT OR IGNORE INTO data_operation_cells (run_id, page_id, property_id, database_id, before_json, after_json, reverted) VALUES ${slice.map(() => "(?, ?, ?, ?, ?, ?, 0)").join(", ")}`,
      )
      .bind(
        ...slice.flatMap((r) => [
          runId,
          r.pageId,
          r.propertyId,
          r.databaseId,
          r.before === undefined ? null : JSON.stringify(r.before),
          r.after === undefined ? null : JSON.stringify(r.after),
        ]),
      ),
  );
  await d1.batch(stmts);
}

async function storedValues(pageIds: string[], propertyIds: string[]) {
  const out = new Map<string, unknown>();
  for (const slice of chunked(pageIds, 80)) {
    const rows = await all<{ page_id: string; property_id: string; value_json: string | null }>(
      `SELECT page_id, property_id, value_json FROM property_values WHERE page_id IN (${placeholders(slice)}) AND property_id IN (${placeholders(propertyIds)})`,
      [...slice, ...propertyIds],
    );
    for (const r of rows)
      out.set(`${r.page_id}:${r.property_id}`, r.value_json ? JSON.parse(r.value_json) : null);
  }
  return out;
}

export async function writePlan(
  user: SessionUser,
  spec: OperationSpec,
  plan: Plan,
  options: { cursor?: string | null; limit?: number } = {},
): Promise<{
  written: { pageId: string; propertyId: string; before: unknown; after: unknown }[];
  rows: number;
  remaining: number;
  cursor: string | null;
}> {
  const pending = plan.rows
    .filter((p) => p.status === "change" && (!options.cursor || p.row.id > options.cursor))
    .sort((a, b) => (a.row.id < b.row.id ? -1 : 1));
  const limit = options.limit ?? STEP_CELLS;
  const take: typeof pending = [];
  let cells = 0;
  for (const p of pending) {
    const n = Object.keys(p.patch).length;
    if (take.length && cells + n > limit) break;
    take.push(p);
    cells += n;
  }
  const bulk: BulkCell[] = take.flatMap((p) =>
    Object.entries(p.patch).map(([propertyId, value]) => ({ pageId: p.row.id, propertyId, value })),
  );
  for (const [propertyId, entry] of linkedGroups(bulk))
    if (entry.ids.size)
      await requireLinkedValues(user, spec.databaseId, { [propertyId]: [...entry.ids] }, [
        ...entry.pages,
      ]);
  if (bulk.length)
    await bulkWriteRows({
      databaseId: spec.databaseId,
      cells: bulk,
      creates: [],
      actorId: user.id,
    });
  const pageIds = take.map((p) => p.row.id);
  const propertyIds = [...new Set(bulk.map((c) => c.propertyId))];
  const stored = bulk.length ? await storedValues(pageIds, propertyIds) : new Map();
  const written = take.flatMap((p) =>
    Object.keys(p.patch).map((propertyId) => ({
      pageId: p.row.id,
      propertyId,
      before: p.before[propertyId] ?? null,
      after: stored.get(`${p.row.id}:${propertyId}`) ?? null,
    })),
  );
  return {
    written,
    rows: take.length,
    remaining: pending.length - take.length,
    cursor: take.length ? take[take.length - 1]!.row.id : (options.cursor ?? null),
  };
}

export async function createMissing(
  user: SessionUser,
  spec: OperationSpec,
  plan: Plan,
  limit = CREATE_CHUNK,
): Promise<string[]> {
  if (!spec.source || !plan.creates.length) return [];
  const creates = plan.creates.slice(0, limit).map((c) => c.values);
  const result = await bulkWriteRows({
    databaseId: spec.source.databaseId,
    cells: [],
    creates,
    actorId: user.id,
  });
  return result.created;
}

export async function stepRun(
  user: SessionUser,
  record: RunRecord,
  preparedIn?: Prepared,
): Promise<RunDTO> {
  if (record.status !== "running") return runDTO(record);
  try {
    const spec = JSON.parse(record.spec_json) as OperationSpec;
    const prepared = preparedIn ?? (await prepareOperation(user, spec));
    const { plan } = await planFor(user, prepared);
    const now = nowIso();

    if (plan.creates.length) {
      const created = await createMissing(user, spec, plan);
      await recordCells(
        record.id,
        created.map((pageId) => ({
          pageId,
          propertyId: CREATED_ROW,
          databaseId: spec.source!.databaseId,
          before: null,
          after: null,
        })),
      );
      await run(
        "UPDATE data_operation_runs SET created_count = created_count + ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
        [created.length, now, record.id, record.workspace_id],
      );
      const next = (await getRun(record.id, record.database_id, record.workspace_id))!;
      return runDTO(next);
    }

    const step = await writePlan(user, spec, plan, { cursor: record.cursor });
    await recordCells(
      record.id,
      step.written.map((w) => ({ ...w, databaseId: spec.databaseId })),
    );
    const processed = record.processed + step.rows;
    const done = step.remaining === 0;
    await run(
      `UPDATE data_operation_runs SET processed = ?, total = ?, rows_changed = rows_changed + ?, cells_changed = cells_changed + ?,
         cursor = ?, status = ?, finished_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?`,
      [
        processed,
        processed + step.remaining,
        step.rows,
        step.written.length,
        step.cursor,
        done ? "done" : "running",
        done ? now : null,
        now,
        record.id,
        record.workspace_id,
      ],
    );
    return runDTO((await getRun(record.id, record.database_id, record.workspace_id))!);
  } catch (error) {
    await finishRun(record, "failed", (error as Error)?.message || "The operation failed");
    throw error;
  }
}

export async function continueInBackground(record: RunRecord): Promise<void> {
  if (record.status !== "running") return;
  await enqueue({ type: "data_operation", runId: record.id, databaseId: record.database_id });
}

export async function handleDataOperationJob(job: { runId: string; databaseId: string }) {
  const workspaceId = await workspaceOfPage(job.databaseId);
  if (!workspaceId) return;
  const record = await getRun(job.runId, job.databaseId, workspaceId);
  if (!record || record.status !== "running") return;
  const actor = await sessionUserById(record.created_by);
  if (!actor) return finishRun(record, "failed", "The person who started this no longer exists");
  const next = await stepRun(actor, record).catch(() => null);
  if (next?.status === "running")
    await enqueue({ type: "data_operation", runId: job.runId, databaseId: job.databaseId });
}

type CellRecord = {
  page_id: string;
  property_id: string;
  database_id: string;
  before_json: string | null;
  after_json: string | null;
};

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Puts back the cells a run changed, skipping any that someone has edited since. */
export async function revertRun(
  user: SessionUser,
  record: RunRecord,
): Promise<{ run: RunDTO; done: boolean; skipped: number }> {
  if (record.status === "running") throw badRequest("Wait for the operation to finish first");
  if (record.status === "reverted") return { run: runDTO(record), done: true, skipped: 0 };
  await requirePermission(user, record.database_id, "edit");
  const cells = await all<CellRecord>(
    `SELECT page_id, property_id, database_id, before_json, after_json FROM data_operation_cells
     WHERE run_id = ? AND reverted = 0 AND property_id != ? LIMIT ?`,
    [record.id, CREATED_ROW, REVERT_CELLS],
  );
  let skipped = 0;
  if (cells.length) {
    const alive = new Set<string>();
    for (const slice of chunked([...new Set(cells.map((c) => c.page_id))], 89))
      for (const r of await all<{ id: string }>(
        `SELECT id FROM pages WHERE database_id = ? AND archived = 0 AND id IN (${placeholders(slice)})`,
        [record.database_id, ...slice],
      ))
        alive.add(r.id);
    const batch = cells.filter((c) => alive.has(c.page_id));
    const current = await storedValues(
      batch.map((c) => c.page_id),
      [...new Set(batch.map((c) => c.property_id))],
    );
    const restore: BulkCell[] = [];
    for (const c of batch) {
      const after = c.after_json ? JSON.parse(c.after_json) : null;
      if (!same(current.get(`${c.page_id}:${c.property_id}`), after)) {
        skipped++;
        continue;
      }
      restore.push({
        pageId: c.page_id,
        propertyId: c.property_id,
        value: c.before_json ? JSON.parse(c.before_json) : null,
      });
    }
    if (restore.length)
      await bulkWriteRows({
        databaseId: record.database_id,
        cells: restore,
        creates: [],
        actorId: user.id,
      });
    for (const slice of chunked(cells, 30))
      await raw().batch(
        slice.map((c) =>
          raw()
            .prepare(
              "UPDATE data_operation_cells SET reverted = 1 WHERE run_id = ? AND page_id = ? AND property_id = ?",
            )
            .bind(record.id, c.page_id, c.property_id),
        ),
      );
    return { run: runDTO(record), done: false, skipped };
  }

  const created = await all<CellRecord>(
    "SELECT page_id, property_id, database_id, before_json, after_json FROM data_operation_cells WHERE run_id = ? AND reverted = 0 AND property_id = ?",
    [record.id, CREATED_ROW],
  );
  for (const c of created) {
    await archivePage(c.page_id, user.id, true).catch(() => {});
    await run(
      "UPDATE data_operation_cells SET reverted = 1 WHERE run_id = ? AND page_id = ? AND property_id = ?",
      [record.id, c.page_id, c.property_id],
    );
  }
  await finishRun(record, "reverted", null);
  return {
    run: runDTO((await getRun(record.id, record.database_id, record.workspace_id))!),
    done: true,
    skipped,
  };
}

/** Runs a saved operation against just the given rows, for automations. No undo is kept. */
export async function runForRows(
  user: SessionUser,
  spec: OperationSpec,
  pageIds: string[],
): Promise<{ rows: number; created: number }> {
  const prepared = await prepareOperation(user, spec);
  let { plan } = await planFor(user, prepared, pageIds);
  let created = 0;
  if (plan.creates.length) {
    created = (await createMissing(user, spec, plan, 20)).length;
    plan = (await planFor(user, prepared, pageIds)).plan;
  }
  const step = await writePlan(user, spec, plan, { limit: STEP_CELLS });
  return { rows: step.rows, created };
}
