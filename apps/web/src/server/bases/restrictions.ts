import { conflict, forbidden } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { all, first, run } from "../db/client";
import type { RecordRestrictionMode } from "../db/schema";

/**
 * Restricted records (docs/permissions.md, "Restricted records"). A rule names the people who
 * may open (`hidden`) or change (`comment`) one record; everyone else, workspace owners
 * included, gets nothing or read-comment-suggest. Rules live in the main database, keyed by
 * base, table and record id, and are read once when a base is opened for someone.
 */
export type RecordRule = {
  tableId: string;
  recordId: number;
  mode: RecordRestrictionMode;
  members: string[];
};

/** What one viewer may do with a base's restricted records, by table. */
export type RecordScope = {
  rules: Map<string, Map<number, RecordRule>>;
  /** Records this viewer never sees. */
  hidden: Map<string, number[]>;
  /** Records this viewer sees but may not change or delete. */
  locked: Map<string, number[]>;
};

export const EMPTY_SCOPE: RecordScope = { rules: new Map(), hidden: new Map(), locked: new Map() };

const parseMembers = (raw: unknown): string[] => {
  try {
    const list = JSON.parse(String(raw ?? "[]"));
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

export async function baseRules(baseId: string): Promise<RecordRule[]> {
  return (
    await all<{
      table_id: string;
      record_id: number;
      mode: RecordRestrictionMode;
      members_json: string;
    }>(
      "SELECT table_id, record_id, mode, members_json FROM record_restrictions WHERE base_id = ?",
      [baseId],
    )
  ).map((r) => ({
    tableId: r.table_id,
    recordId: Number(r.record_id),
    mode: r.mode,
    members: parseMembers(r.members_json),
  }));
}

/** Records with a rule that hides them from someone: never pushed to a room with their values. */
export function hiddenFromSomeone(scope: RecordScope, tableId: string): Set<number> {
  const out = new Set<number>();
  for (const [id, rule] of scope.rules.get(tableId) ?? []) if (rule.mode === "hidden") out.add(id);
  return out;
}

/**
 * The scope for a person (`userId`), or for nobody in particular (`null`: automations, syncs
 * and other system paths, which see and write everything).
 */
export async function recordScopeFor(baseId: string, userId: string | null): Promise<RecordScope> {
  const rules = await baseRules(baseId);
  if (!rules.length) return EMPTY_SCOPE;
  const scope: RecordScope = { rules: new Map(), hidden: new Map(), locked: new Map() };
  for (const rule of rules) {
    const byTable = scope.rules.get(rule.tableId) ?? new Map<number, RecordRule>();
    byTable.set(rule.recordId, rule);
    scope.rules.set(rule.tableId, byTable);
    // System paths still know the rules (so live updates don't broadcast hidden records),
    // but aren't held back by them.
    if (!userId || rule.members.includes(userId)) continue;
    const into = rule.mode === "hidden" ? scope.hidden : scope.locked;
    into.set(rule.tableId, [...(into.get(rule.tableId) ?? []), rule.recordId]);
  }
  return scope;
}

/** Hidden and locked together: what this viewer may not write. */
export function unwritable(scope: RecordScope, tableId: string): number[] {
  return [...(scope.hidden.get(tableId) ?? []), ...(scope.locked.get(tableId) ?? [])];
}

export function requireWritable(scope: RecordScope, tableId: string, ids: number[]): void {
  const blocked = new Set(unwritable(scope, tableId));
  if (!blocked.size) return;
  if (ids.some((id) => blocked.has(id)))
    throw forbidden("This record is restricted: only the people added to it can change it");
}

export function ruleOf(scope: RecordScope, tableId: string, recordId: number): RecordRule | null {
  return scope.rules.get(tableId)?.get(recordId) ?? null;
}

export async function setRecordRule(
  baseId: string,
  tableId: string,
  recordId: number,
  input: { mode: RecordRestrictionMode | "off"; members: string[] },
  actorId: string,
): Promise<RecordRule | null> {
  const existing = await first<{ members_json: string }>(
    "SELECT members_json FROM record_restrictions WHERE base_id = ? AND table_id = ? AND record_id = ?",
    [baseId, tableId, recordId],
  );
  // Only the people added to a restricted record may change who else is.
  if (existing && !parseMembers(existing.members_json).includes(actorId))
    throw forbidden("Only the people added to this record can change who has access to it");
  if (input.mode === "off") {
    await run(
      "DELETE FROM record_restrictions WHERE base_id = ? AND table_id = ? AND record_id = ?",
      [baseId, tableId, recordId],
    );
    return null;
  }
  // Whoever restricts it stays on it, so nobody locks a record out from under themselves.
  const members = [...new Set([actorId, ...input.members])];
  if (!members.length) throw conflict("A restricted record needs at least one person");
  const now = nowIso();
  await run(
    `INSERT INTO record_restrictions (base_id, table_id, record_id, mode, members_json, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (base_id, table_id, record_id) DO UPDATE SET mode = excluded.mode, members_json = excluded.members_json, updated_at = excluded.updated_at`,
    [baseId, tableId, recordId, input.mode, JSON.stringify(members), actorId, now, now],
  );
  return { tableId, recordId, mode: input.mode, members };
}
