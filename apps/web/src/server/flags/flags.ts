import { badRequest, conflict, notFound } from "@/lib/errors";
import { type FlagContext, type FlagRule, evaluateFlag, isFlagKey } from "@/lib/flags";
import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { localCached, localDelete } from "../cache/local";
import { db } from "../db/client";
import { featureFlags } from "../db/schema";
import { type PlatformAdminContext, auditEntry } from "../tenancy/platform";

export type FlagRow = typeof featureFlags.$inferSelect;

const CACHE_KEY = "flags:all";
// Isolates cache for a few seconds, so a change in the console reaches every Worker within this.
const TTL_MS = 10_000;

const ruleOf = (row: FlagRow): FlagRule => ({
  enabled: !!row.enabled,
  rolloutPercent: row.rolloutPercent,
  planIds: row.planIds ?? [],
  workspaceIds: row.workspaceIds ?? [],
});

/** Every live flag in one query, cached per isolate. Evaluating a flag never touches D1 itself. */
async function liveFlags(): Promise<Map<string, FlagRule>> {
  return localCached(CACHE_KEY, TTL_MS, async () => {
    const rows = await db().select().from(featureFlags);
    return new Map(rows.filter((r) => !r.archivedAt).map((r) => [r.key, ruleOf(r)] as const));
  });
}

/** Whether a flag is on. A flag that does not exist is off. */
export async function flagEnabled(key: string, ctx: FlagContext): Promise<boolean> {
  const rule = (await liveFlags()).get(key);
  return rule ? evaluateFlag(key, rule, ctx) : false;
}

/** Every flag that is on for the context, for handing to the client in one go. */
export async function enabledFlags(ctx: FlagContext): Promise<string[]> {
  const out: string[] = [];
  for (const [key, rule] of await liveFlags()) if (evaluateFlag(key, rule, ctx)) out.push(key);
  return out.sort();
}

export async function listFlags(): Promise<FlagRow[]> {
  const rows = await db().select().from(featureFlags);
  return rows.sort((a, b) => a.key.localeCompare(b.key));
}

export type FlagInput = {
  description?: string;
  enabled?: boolean;
  rolloutPercent?: number;
  planIds?: string[];
  workspaceIds?: string[];
};

const clean = (list: string[] | undefined) =>
  list ? [...new Set(list.map((s) => s.trim()).filter(Boolean))] : undefined;

export async function createFlag(
  actor: PlatformAdminContext,
  key: string,
  input: FlagInput,
  ip: string | null,
): Promise<FlagRow> {
  if (!isFlagKey(key))
    throw badRequest("Use lowercase letters, numbers, dots, dashes or underscores");
  if (await db().query.featureFlags.findFirst({ where: eq(featureFlags.key, key) }))
    throw conflict("A flag with that key already exists");
  const now = nowIso();
  const row: FlagRow = {
    key,
    description: input.description?.trim() ?? "",
    enabled: input.enabled ? 1 : 0,
    rolloutPercent: input.rolloutPercent ?? 100,
    planIds: clean(input.planIds) ?? [],
    workspaceIds: clean(input.workspaceIds) ?? [],
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    updatedBy: actor.user.id,
  };
  await db().batch([
    db().insert(featureFlags).values(row),
    auditEntry(actor, {
      action: "flag.create",
      targetType: "flag",
      targetId: key,
      metadata: {
        enabled: !!row.enabled,
        planIds: row.planIds,
        rolloutPercent: row.rolloutPercent,
      },
      ipHash: ip,
    }),
  ] as [any, ...any[]]);
  localDelete(CACHE_KEY);
  return row;
}

export async function updateFlag(
  actor: PlatformAdminContext,
  key: string,
  input: FlagInput & { archived?: boolean },
  reason: string | null,
  ip: string | null,
): Promise<FlagRow> {
  const before = await db().query.featureFlags.findFirst({ where: eq(featureFlags.key, key) });
  if (!before) throw notFound("Flag not found");
  const now = nowIso();
  const next: FlagRow = {
    ...before,
    description: input.description?.trim() ?? before.description,
    enabled: input.enabled === undefined ? before.enabled : input.enabled ? 1 : 0,
    rolloutPercent: input.rolloutPercent ?? before.rolloutPercent,
    planIds: clean(input.planIds) ?? before.planIds,
    workspaceIds: clean(input.workspaceIds) ?? before.workspaceIds,
    archivedAt: input.archived === undefined ? before.archivedAt : input.archived ? now : null,
    updatedAt: now,
    updatedBy: actor.user.id,
  };
  const changed = (["enabled", "rolloutPercent", "planIds", "workspaceIds", "archivedAt"] as const)
    .filter((k) => JSON.stringify(before[k]) !== JSON.stringify(next[k]))
    .map((k) => ({ field: k, from: before[k], to: next[k] }));
  await db().batch([
    db().update(featureFlags).set(next).where(eq(featureFlags.key, key)),
    auditEntry(actor, {
      action:
        before.enabled !== next.enabled
          ? next.enabled
            ? "flag.enable"
            : "flag.disable"
          : input.archived !== undefined
            ? input.archived
              ? "flag.archive"
              : "flag.restore"
            : "flag.update",
      targetType: "flag",
      targetId: key,
      reason,
      metadata: { changed },
      ipHash: ip,
    }),
  ] as [any, ...any[]]);
  localDelete(CACHE_KEY);
  return next;
}
