import { badRequest, conflict, notFound } from "@/lib/errors";
import {
  type Assignment,
  type ExperimentRule,
  type Variant,
  type VariantResult,
  assignVariant,
  experimentUnit,
  summariseResults,
} from "@/lib/experiment";
import { type FlagContext, isFlagKey } from "@/lib/flags";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { localCached, localDelete, localGet, localSet } from "../cache/local";
import { all, db } from "../db/client";
import { experimentConversions, experimentExposures, experiments } from "../db/schema";
import { type PlatformAdminContext, auditEntry } from "../tenancy/platform";

export type ExperimentRow = typeof experiments.$inferSelect;
export type ExperimentStatus = ExperimentRow["status"];

const CACHE_KEY = "experiments:live";
const TTL_MS = 10_000;

const ruleOf = (row: ExperimentRow): ExperimentRule => ({
  key: row.key,
  status: row.status,
  variants: row.variantsJson,
  unit: row.unit,
  planIds: row.planIds ?? [],
  trafficPercent: row.trafficPercent,
  winner: row.winner,
});

/** Running experiments, and concluded ones that have a winner to roll out. One cached query. */
async function liveExperiments(): Promise<
  Map<string, { id: string; goal: string; rule: ExperimentRule }>
> {
  return localCached(CACHE_KEY, TTL_MS, async () => {
    const rows = await db().select().from(experiments);
    return new Map(
      rows
        .filter((r) => r.status === "running" || (r.status === "concluded" && r.winner))
        .map((r) => [r.key, { id: r.id, goal: r.goal, rule: ruleOf(r) }] as const),
    );
  });
}

/**
 * The variant this context sees for an experiment, and a note of the exposure the first time
 * this isolate sees a unit in it (the database keeps one row per unit, so repeats are cheap).
 * An unknown or inactive experiment is control, which callers treat as "the current behaviour".
 */
export async function experimentVariant(
  key: string,
  ctx: FlagContext,
  fallback = "control",
): Promise<string> {
  const live = (await liveExperiments()).get(key);
  if (!live) return fallback;
  const a = assignVariant(live.rule, ctx);
  if (a.enrolled) void recordExposure(live.id, live.rule, ctx, a).catch(() => {});
  return a.variant;
}

async function recordExposure(
  id: string,
  rule: ExperimentRule,
  ctx: FlagContext,
  a: Assignment,
): Promise<void> {
  const unit = experimentUnit(rule, ctx);
  if (!unit) return;
  const seen = `expo:${id}:${unit}`;
  if (localGet(seen)) return;
  localSet(seen, true, 6 * 60 * 60_000);
  await db()
    .insert(experimentExposures)
    .values({ experimentId: id, unitId: unit, variant: a.variant, firstSeenAt: nowIso() })
    .onConflictDoNothing();
}

/**
 * Counts a conversion for everyone enrolled in a running experiment whose goal is this event.
 * Only units that were exposed count, so an event from someone outside the experiment is ignored.
 */
export async function trackExperimentEvent(event: string, ctx: FlagContext): Promise<void> {
  for (const { id, goal, rule } of (await liveExperiments()).values()) {
    if (goal !== event || rule.status !== "running") continue;
    const unit = experimentUnit(rule, ctx);
    if (!unit) continue;
    const a = assignVariant(rule, ctx);
    if (!a.enrolled) continue;
    await recordExposure(id, rule, ctx, a);
    await db()
      .insert(experimentConversions)
      .values({ experimentId: id, unitId: unit, event, createdAt: nowIso() })
      .onConflictDoNothing();
  }
}

/**
 * Makes sure a built-in experiment exists, running, the first time code needs it. A row that is
 * already there (paused, concluded or edited by an admin) is left exactly as it is, and the
 * cache is refreshed only when a row was added. Returns whether this call added it.
 */
export async function ensureExperiment(
  key: string,
  def: {
    name: string;
    description: string;
    goal: string;
    variants: Variant[];
    unit: "user" | "workspace";
  },
): Promise<boolean> {
  if (localGet(`exp-ensured:${key}`)) return false;
  const existing = await db().query.experiments.findFirst({ where: eq(experiments.key, key) });
  localSet(`exp-ensured:${key}`, true, 10 * 60_000);
  if (existing) return false;
  const now = nowIso();
  await db()
    .insert(experiments)
    .values({
      id: newId(),
      key,
      name: def.name,
      description: def.description,
      status: "running",
      variantsJson: validateVariants(def.variants),
      unit: def.unit,
      planIds: [],
      trafficPercent: 100,
      goal: def.goal,
      winner: null,
      startedAt: now,
      endedAt: null,
      createdAt: now,
      updatedAt: now,
      createdBy: null,
    })
    .onConflictDoNothing();
  localDelete(CACHE_KEY);
  return true;
}

export async function listExperiments(): Promise<ExperimentRow[]> {
  const rows = await db().select().from(experiments);
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getExperiment(id: string): Promise<ExperimentRow> {
  const row = await db().query.experiments.findFirst({ where: eq(experiments.id, id) });
  if (!row) throw notFound("Experiment not found");
  return row;
}

export type ExperimentResults = {
  rows: VariantResult[];
  totalExposures: number;
  /** The variant that is ahead with p < 0.05 and at least 100 exposures each, if any. */
  leader: string | null;
};

export async function experimentResults(row: ExperimentRow): Promise<ExperimentResults> {
  const exposures = await all<{ variant: string; n: number }>(
    "SELECT variant, COUNT(*) AS n FROM experiment_exposures WHERE experiment_id = ? GROUP BY variant",
    [row.id],
  );
  const conversions = await all<{ variant: string; n: number }>(
    `SELECT e.variant AS variant, COUNT(*) AS n
     FROM experiment_conversions c
     JOIN experiment_exposures e ON e.experiment_id = c.experiment_id AND e.unit_id = c.unit_id
     WHERE c.experiment_id = ? AND c.event = ? GROUP BY e.variant`,
    [row.id, row.goal],
  );
  const counts: Record<string, { exposures: number; conversions: number }> = {};
  for (const v of row.variantsJson) counts[v.key] = { exposures: 0, conversions: 0 };
  for (const e of exposures) if (counts[e.variant]) counts[e.variant].exposures = e.n;
  for (const c of conversions) if (counts[c.variant]) counts[c.variant].conversions = c.n;
  const rows = summariseResults(row.variantsJson, counts);
  const leader = rows
    .filter((r) => r.pValue !== null && r.pValue < 0.05 && (r.lift ?? 0) > 0 && r.exposures >= 100)
    .sort((a, b) => (b.lift ?? 0) - (a.lift ?? 0))[0];
  return {
    rows,
    totalExposures: rows.reduce((n, r) => n + r.exposures, 0),
    leader: leader?.variant ?? null,
  };
}

const VARIANT_KEY = /^[a-z][a-z0-9_-]{0,31}$/;

export function validateVariants(variants: Variant[]): Variant[] {
  if (variants.length < 2 || variants.length > 6) throw badRequest("Use between 2 and 6 variants");
  const seen = new Set<string>();
  for (const v of variants) {
    if (!VARIANT_KEY.test(v.key)) throw badRequest(`"${v.key}" is not a valid variant key`);
    if (seen.has(v.key)) throw badRequest(`Variant "${v.key}" is listed twice`);
    seen.add(v.key);
    if (!Number.isFinite(v.weight) || v.weight < 0) throw badRequest("Weights cannot be negative");
  }
  if (variants.reduce((n, v) => n + v.weight, 0) <= 0)
    throw badRequest("Give a variant some weight");
  return variants.map((v) => ({ key: v.key, weight: Math.round(v.weight) }));
}

export type ExperimentInput = {
  name: string;
  description?: string;
  variants: Variant[];
  unit?: "user" | "workspace";
  planIds?: string[];
  trafficPercent?: number;
  goal?: string;
};

export async function createExperiment(
  actor: PlatformAdminContext,
  key: string,
  input: ExperimentInput,
  ip: string | null,
): Promise<ExperimentRow> {
  if (!isFlagKey(key))
    throw badRequest("Use lowercase letters, numbers, dots, dashes or underscores");
  if (await db().query.experiments.findFirst({ where: eq(experiments.key, key) }))
    throw conflict("An experiment with that key already exists");
  const now = nowIso();
  const row: ExperimentRow = {
    id: newId(),
    key,
    name: input.name.trim(),
    description: input.description?.trim() ?? "",
    status: "draft",
    variantsJson: validateVariants(input.variants),
    unit: input.unit ?? "workspace",
    planIds: [...new Set((input.planIds ?? []).map((s) => s.trim()).filter(Boolean))],
    trafficPercent: input.trafficPercent ?? 100,
    goal: input.goal?.trim() ?? "",
    winner: null,
    startedAt: null,
    endedAt: null,
    createdAt: now,
    updatedAt: now,
    createdBy: actor.user.id,
  };
  await db().batch([
    db().insert(experiments).values(row),
    auditEntry(actor, {
      action: "experiment.create",
      targetType: "experiment",
      targetId: row.id,
      metadata: { key, variants: row.variantsJson },
      ipHash: ip,
    }),
  ] as [any, ...any[]]);
  localDelete(CACHE_KEY);
  return row;
}

/** What may change while a draft; once it has run, only the traffic share and description. */
export async function updateExperiment(
  actor: PlatformAdminContext,
  id: string,
  input: Partial<ExperimentInput>,
  ip: string | null,
): Promise<ExperimentRow> {
  const before = await getExperiment(id);
  const locked = before.status !== "draft";
  if (locked && (input.variants || input.unit || input.goal !== undefined))
    throw conflict("Variants, unit and goal cannot change once an experiment has started");
  const next: ExperimentRow = {
    ...before,
    name: input.name?.trim() || before.name,
    description: input.description?.trim() ?? before.description,
    variantsJson: input.variants ? validateVariants(input.variants) : before.variantsJson,
    unit: input.unit ?? before.unit,
    planIds: input.planIds
      ? [...new Set(input.planIds.map((s) => s.trim()).filter(Boolean))]
      : before.planIds,
    trafficPercent: input.trafficPercent ?? before.trafficPercent,
    goal: input.goal?.trim() ?? before.goal,
    updatedAt: nowIso(),
  };
  await db().batch([
    db().update(experiments).set(next).where(eq(experiments.id, id)),
    auditEntry(actor, {
      action: "experiment.update",
      targetType: "experiment",
      targetId: id,
      metadata: { key: before.key },
      ipHash: ip,
    }),
  ] as [any, ...any[]]);
  localDelete(CACHE_KEY);
  return next;
}

export type ExperimentAction =
  | { type: "start" }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "conclude"; winner: string | null };

export async function transitionExperiment(
  actor: PlatformAdminContext,
  id: string,
  action: ExperimentAction,
  reason: string | null,
  ip: string | null,
): Promise<ExperimentRow> {
  const before = await getExperiment(id);
  const now = nowIso();
  const patch: Partial<ExperimentRow> = { updatedAt: now };
  const from = before.status;
  switch (action.type) {
    case "start":
      if (from !== "draft") throw conflict("Only a draft can be started");
      if (!before.goal)
        throw badRequest("Set a goal event before starting, or there is nothing to measure");
      patch.status = "running";
      patch.startedAt = now;
      break;
    case "pause":
      if (from !== "running") throw conflict("Only a running experiment can be paused");
      patch.status = "paused";
      break;
    case "resume":
      if (from !== "paused") throw conflict("Only a paused experiment can be resumed");
      patch.status = "running";
      break;
    case "conclude":
      if (from === "draft" || from === "concluded")
        throw conflict("This experiment is not running");
      if (action.winner && !before.variantsJson.some((v) => v.key === action.winner))
        throw badRequest("That is not one of this experiment's variants");
      patch.status = "concluded";
      patch.winner = action.winner;
      patch.endedAt = now;
      break;
  }
  await db().batch([
    db().update(experiments).set(patch).where(eq(experiments.id, id)),
    auditEntry(actor, {
      action: `experiment.${action.type}`,
      targetType: "experiment",
      targetId: id,
      reason,
      metadata: { key: before.key, from, to: patch.status, winner: patch.winner ?? null },
      ipHash: ip,
    }),
  ] as [any, ...any[]]);
  localDelete(CACHE_KEY);
  return { ...before, ...patch } as ExperimentRow;
}

export async function deleteDraftExperiment(
  actor: PlatformAdminContext,
  id: string,
  ip: string | null,
): Promise<void> {
  const before = await getExperiment(id);
  if (before.status !== "draft") throw conflict("Only a draft can be deleted; conclude it instead");
  await db().batch([
    db().delete(experiments).where(eq(experiments.id, id)),
    auditEntry(actor, {
      action: "experiment.delete",
      targetType: "experiment",
      targetId: id,
      metadata: { key: before.key },
      ipHash: ip,
    }),
  ] as [any, ...any[]]);
  localDelete(CACHE_KEY);
}
