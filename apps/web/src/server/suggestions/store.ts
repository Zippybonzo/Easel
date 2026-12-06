import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import type {
  BlockDraft,
  SuggestionDTO,
  SuggestionOp,
  SuggestionTarget,
} from "@/suggestions/types";
import { eq } from "drizzle-orm";
import { all, db, first, run } from "../db/client";
import { suggestions } from "../db/schema";
import type { SuggestionStatus } from "../db/schema";

type Row = {
  id: string;
  page_id: string;
  target: SuggestionTarget;
  op: SuggestionOp;
  item_key: string;
  target_id: string | null;
  table_id: string | null;
  field_id: string | null;
  anchor_id: string | null;
  placement: "after" | "before" | "child" | null;
  before_json: string | null;
  after_json: string | null;
  author_id: string;
  status: SuggestionStatus;
  created_at: string;
  updated_at: string;
  author_name?: string | null;
  author_avatar?: string | null;
};

const parse = (raw: string | null): unknown => {
  if (raw === null || raw === undefined) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

const toDTO = (r: Row): SuggestionDTO => ({
  id: r.id,
  pageId: r.page_id,
  target: r.target,
  op: r.op,
  targetId: r.target_id,
  tableId: r.table_id,
  fieldId: r.field_id,
  anchorId: r.anchor_id,
  placement: r.placement,
  before: parse(r.before_json),
  after: parse(r.after_json),
  author: { id: r.author_id, name: r.author_name || "Someone", avatarUrl: r.author_avatar ?? null },
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const eqId = (id: string) => eq(suggestions.id, id);

const SELECT = `SELECT s.*, COALESCE(u.global_name, u.username) AS author_name, u.avatar_url AS author_avatar
  FROM suggestions s LEFT JOIN users u ON u.id = s.author_id`;

/** Open suggestions on a page (or a database's rows, or a base's records), oldest first. */
export async function openSuggestions(pageId: string): Promise<SuggestionDTO[]> {
  return (
    await all<Row>(
      `${SELECT} WHERE s.page_id = ? AND s.status = 'open' ORDER BY s.created_at LIMIT 2000`,
      [pageId],
    )
  ).map(toDTO);
}

/** The ids of this person's suggestions here settled in the last ten minutes. */
export async function recentlyResolved(pageId: string, authorId: string): Promise<string[]> {
  const since = new Date(Date.now() - 10 * 60_000).toISOString();
  return (
    await all<{ id: string }>(
      "SELECT id FROM suggestions WHERE page_id = ? AND author_id = ? AND status != 'open' AND resolved_at > ? ORDER BY resolved_at DESC LIMIT 200",
      [pageId, authorId, since],
    )
  ).map((r) => r.id);
}

export async function suggestionById(
  id: string,
): Promise<(SuggestionDTO & { workspaceId: string; status: SuggestionStatus }) | null> {
  const row = await first<Row & { workspace_id: string }>(`${SELECT} WHERE s.id = ?`, [id]);
  return row ? { ...toDTO(row), workspaceId: row.workspace_id, status: row.status } : null;
}

/**
 * Replaces this person's open block suggestions on a page with the ones their suggesting
 * session now holds. The editor always sends the whole set: a change typed back to how it was
 * simply isn't in it any more, and its suggestion goes.
 */
export async function saveBlockDrafts(
  workspaceId: string,
  pageId: string,
  authorId: string,
  drafts: BlockDraft[],
): Promise<void> {
  const existing = await all<{ id: string; item_key: string }>(
    "SELECT id, item_key FROM suggestions WHERE page_id = ? AND author_id = ? AND target = 'block' AND status = 'open'",
    [pageId, authorId],
  );
  const byKey = new Map(existing.map((e) => [e.item_key, e.id]));
  const now = nowIso();
  const keep = new Set<string>();
  const statements: any[] = [];
  for (const draft of drafts) {
    const key = `block:${draft.key}`;
    keep.add(key);
    const id = byKey.get(key);
    const values = {
      op: draft.op,
      targetId: draft.targetId,
      anchorId: draft.anchorId,
      placement: draft.placement,
      beforeJson: draft.before,
      afterJson: draft.after,
      updatedAt: now,
    };
    if (id) statements.push(db().update(suggestions).set(values).where(eqId(id)));
    else
      statements.push(
        db()
          .insert(suggestions)
          .values({
            id: newId(),
            workspaceId,
            pageId,
            target: "block",
            itemKey: key,
            authorId,
            status: "open",
            createdAt: now,
            ...values,
          }),
      );
  }
  for (const e of existing)
    if (!keep.has(e.item_key)) statements.push(db().delete(suggestions).where(eqId(e.id)));
  if (statements.length) await db().batch(statements as [any, ...any[]]);
}

/**
 * One cell, row or record suggestion. Suggesting again on the same thing replaces the earlier
 * value rather than adding a second suggestion; suggesting the value it already has withdraws it.
 */
export async function upsertSuggestion(input: {
  workspaceId: string;
  pageId: string;
  target: Exclude<SuggestionTarget, "block">;
  op: "update" | "create" | "delete";
  itemKey: string;
  targetId: string | null;
  tableId: string | null;
  fieldId: string | null;
  before: unknown;
  after: unknown;
  authorId: string;
}): Promise<string | null> {
  const existing = await first<{ id: string; before_json: string | null }>(
    "SELECT id, before_json FROM suggestions WHERE page_id = ? AND author_id = ? AND item_key = ? AND status = 'open'",
    [input.pageId, input.authorId, input.itemKey],
  );
  const now = nowIso();
  // The value the change was suggested against stays the first one seen.
  const before = existing ? parse(existing.before_json) : input.before;
  if (input.op === "update" && sameValue(before, input.after)) {
    if (existing) await run("DELETE FROM suggestions WHERE id = ?", [existing.id]);
    return null;
  }
  if (existing) {
    await run("UPDATE suggestions SET after_json = ?, op = ?, updated_at = ? WHERE id = ?", [
      JSON.stringify(input.after ?? null),
      input.op,
      now,
      existing.id,
    ]);
    return existing.id;
  }
  const id = newId();
  await db()
    .insert(suggestions)
    .values({
      id,
      workspaceId: input.workspaceId,
      pageId: input.pageId,
      target: input.target,
      op: input.op,
      itemKey: input.itemKey,
      targetId: input.targetId,
      tableId: input.tableId,
      fieldId: input.fieldId,
      beforeJson: before,
      afterJson: input.after ?? null,
      authorId: input.authorId,
      status: "open",
      createdAt: now,
      updatedAt: now,
    });
  return id;
}

const isEmpty = (v: unknown) =>
  v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);

export function sameValue(a: unknown, b: unknown): boolean {
  if (isEmpty(a) && isEmpty(b)) return true;
  return JSON.stringify(a) === JSON.stringify(b);
}

export async function markResolved(
  id: string,
  status: Exclude<SuggestionStatus, "open">,
  actorId: string,
): Promise<boolean> {
  const now = nowIso();
  const res = await first<{ id: string }>(
    "UPDATE suggestions SET status = ?, resolved_by = ?, resolved_at = ?, updated_at = ? WHERE id = ? AND status = 'open' RETURNING id",
    [status, actorId, now, now, id],
  );
  return !!res;
}

/** A row or record that went away takes its open suggestions with it. */
export async function dropSuggestionsFor(pageId: string, targetIds: string[]): Promise<void> {
  if (!targetIds.length) return;
  await run(
    "UPDATE suggestions SET status = 'rejected', updated_at = ? WHERE page_id = ? AND status = 'open' AND target_id IN (SELECT value FROM json_each(?))",
    [nowIso(), pageId, JSON.stringify(targetIds)],
  );
}
