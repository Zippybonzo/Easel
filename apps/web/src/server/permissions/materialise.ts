import { nowIso } from "@/lib/time";
import { and, eq } from "drizzle-orm";
import { all, db } from "../db/client";
import { pageShares } from "../db/schema";
import { bumpPermissionVersion } from "./resolve";

const BATCH = 500;

export async function childPageIds(parentId: string): Promise<string[]> {
  const rows = await all<{ id: string }>(
    "SELECT id FROM pages WHERE parent_id = ? AND parent_type IN ('page','database')",
    [parentId],
  );
  return rows.map((r) => r.id);
}

export async function descendantPageIds(rootId: string, limit = 20000): Promise<string[]> {
  const out: string[] = [];
  let frontier = [rootId];
  while (frontier.length && out.length < limit) {
    const next: string[] = [];
    for (let i = 0; i < frontier.length; i += 50) {
      const slice = frontier.slice(i, i + 50);
      const placeholders = slice.map(() => "?").join(",");
      const rows = await all<{ id: string }>(
        `SELECT id FROM pages WHERE parent_id IN (${placeholders}) AND parent_type IN ('page','database')`,
        slice,
      );
      next.push(...rows.map((r) => r.id));
    }
    out.push(...next);
    frontier = next;
  }
  return out;
}

export async function materialiseShares(
  pageId: string,
  options: { cursorDepth?: number } = {},
): Promise<{ updated: number; pending: string[] }> {
  const own = await db()
    .select()
    .from(pageShares)
    .where(and(eq(pageShares.pageId, pageId), eq(pageShares.inherited, 0)));
  const inheritedFromAbove = await db()
    .select()
    .from(pageShares)
    .where(and(eq(pageShares.pageId, pageId), eq(pageShares.inherited, 1)));

  const effective = [...inheritedFromAbove, ...own];
  const children = await childPageIds(pageId);
  if (!children.length) return { updated: 0, pending: [] };

  const now = nowIso();
  let updated = 0;
  for (let i = 0; i < children.length; i += BATCH) {
    const slice = children.slice(i, i + BATCH);
    const stmts: any[] = [];
    for (const childId of slice) {
      stmts.push(
        db()
          .delete(pageShares)
          .where(and(eq(pageShares.pageId, childId), eq(pageShares.inherited, 1))),
      );
      for (const share of effective) {
        stmts.push(
          db()
            .insert(pageShares)
            .values({
              pageId: childId,
              subjectType: share.subjectType,
              subjectId: share.subjectId,
              role: share.role,
              inherited: 1,
              sourcePageId: share.sourcePageId ?? pageId,
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoNothing(),
        );
      }
      updated++;
    }
    if (stmts.length) await db().batch(stmts as [any, ...any[]]);
  }

  await bumpPermissionVersion();
  return { updated, pending: children };
}

export async function clearInheritedShares(pageId: string): Promise<void> {
  await db()
    .delete(pageShares)
    .where(and(eq(pageShares.pageId, pageId), eq(pageShares.inherited, 1)));
}
