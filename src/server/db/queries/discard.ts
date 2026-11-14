import { isBlankDocument } from "@/lib/block-schema";
import { workspacePath } from "@/lib/paths";
import { nowIso } from "@/lib/time";
import { type UntouchedFacts, type UntouchedReason, untouchedVerdict } from "@/lib/untouched-page";
import type { SessionUser } from "../../auth/session";
import { env, waitUntil } from "../../cf";
import { notifyPagesChanged } from "../../collab/pages-changed";
import { discardCheck, setPageArchived } from "../../durable-objects/client";
import { atLeast, resolvePagePermission } from "../../permissions";
import { enqueue } from "../../queue/producer";
import { first, raw } from "../client";

/*
 * Discarding a page that was made and never used ("+", then a change of mind).
 *
 * What it does to the row: the page is marked archived and `deleted_permanently_at` is set, the
 * pair that already means "gone from every list, Trash included" (Trash and the restore paths
 * skip such rows). Its "created" activity line and its visits go too, so Updates and Recents
 * carry no trace. The row itself stays until the daily purge removes archived pages after 30
 * days, which (1) lets a back button or an old link land on its parent instead of an error, and
 * (2) leaves a quiet way back should the rule ever be wrong about a page: nothing that held
 * content is ever deleted outright by this path.
 *
 * The rule is `untouchedVerdict` (src/lib/untouched-page.ts), checked here in three steps:
 *  1. one SQL read of every fact the rule needs, and the verdict;
 *  2. the page's Durable Object: is the live body blank, was it ever not, was a file ever
 *     placed, does anyone else have it open? On yes it closes the page to writes at once;
 *  3. one conditional UPDATE that repeats every D1 condition (title, icon, cover, comments,
 *     children, shares, visits by others, history...) and pins the body row as read in step 1,
 *     so anything that lands between the read and the write makes it a no.
 * Any doubt, including a Durable Object that cannot be reached, leaves the page as it is.
 */

/** SQL conditions on the outer `pages` row; each true means "this page was used". */
const USED = {
  hasChildren: "EXISTS (SELECT 1 FROM pages c WHERE c.parent_id = pages.id)",
  hasComments: "EXISTS (SELECT 1 FROM comments c WHERE c.page_id = pages.id)",
  openedByOthers: `EXISTS (SELECT 1 FROM page_visits v WHERE v.page_id = pages.id AND v.user_id IS NOT pages.created_by)
    OR EXISTS (SELECT 1 FROM page_viewer_daily v WHERE v.page_id = pages.id AND v.user_id IS NOT pages.created_by)`,
  favorited: "EXISTS (SELECT 1 FROM page_favorites f WHERE f.page_id = pages.id)",
  shared: `EXISTS (SELECT 1 FROM page_shares s WHERE s.page_id = pages.id AND s.inherited = 0)
    OR EXISTS (SELECT 1 FROM workspace_invites i WHERE i.page_id = pages.id)`,
  published: "EXISTS (SELECT 1 FROM published_pages x WHERE x.page_id = pages.id)",
  hasAccessRequests: "EXISTS (SELECT 1 FROM access_requests r WHERE r.page_id = pages.id)",
  hasHistory:
    "EXISTS (SELECT 1 FROM activity a WHERE a.page_id = pages.id AND a.kind <> 'page.created')",
  hasVersions: "EXISTS (SELECT 1 FROM page_versions pv WHERE pv.page_id = pages.id)",
  hasFiles: "EXISTS (SELECT 1 FROM file_refs fr WHERE fr.page_id = pages.id)",
  linkedFrom:
    "EXISTS (SELECT 1 FROM page_block_index b WHERE b.ref_page_id = pages.id AND b.page_id <> pages.id)",
  hasBlockRefs: "EXISTS (SELECT 1 FROM page_block_index b WHERE b.page_id = pages.id)",
  referenced: `EXISTS (SELECT 1 FROM relations r WHERE r.from_page_id = pages.id)
    OR EXISTS (SELECT 1 FROM relations r WHERE r.to_page_id = pages.id)
    OR EXISTS (SELECT 1 FROM page_reminders pr WHERE pr.page_id = pages.id)
    OR EXISTS (SELECT 1 FROM views w WHERE w.container_id = pages.id)`,
} as const satisfies Partial<Record<keyof UntouchedFacts, string>>;

const USED_KEYS = Object.keys(USED) as (keyof typeof USED)[];

/** Blank in SQL terms: nothing but white space. Words are checked again in JS. */
const BLANK_TEXT = (column: string) =>
  `trim(COALESCE(${column}, ''), ' ' || char(9) || char(10) || char(13) || char(160)) = ''`;

const NO_JSON = (column: string) => `(${column} IS NULL OR ${column} = 'null')`;

type FactsRow = {
  id: string;
  kind: string;
  parent_type: string;
  parent_id: string | null;
  database_id: string | null;
  workspace_id: string | null;
  title: string | null;
  description: string | null;
  icon_json: string | null;
  cover_json: string | null;
  locked: number;
  archived: number;
  deleted_permanently_at: string | null;
  is_template: number | null;
  created_by: string | null;
  created_at: string | null;
  snapshot_json: string | null;
  plain_text: string | null;
  doc_updated_at: string | null;
} & Record<keyof typeof USED, number>;

export async function discardFacts(
  pageId: string,
): Promise<{ row: FactsRow; facts: UntouchedFacts } | null> {
  const row = await first<FactsRow>(
    `SELECT pages.id, pages.kind, pages.parent_type, pages.parent_id, pages.database_id,
       pages.workspace_id, pages.title, pages.description, pages.icon_json, pages.cover_json,
       pages.locked, pages.archived, pages.deleted_permanently_at, pages.created_by, pages.created_at,
       json_extract(pages.properties_cache_json, '$.__is_template') AS is_template,
       d.snapshot_json, d.plain_text, d.updated_at AS doc_updated_at,
       ${USED_KEYS.map((key) => `(${USED[key]}) AS ${key}`).join(",\n       ")}
     FROM pages LEFT JOIN page_documents d ON d.page_id = pages.id
     WHERE pages.id = ?`,
    [pageId],
  );
  if (!row) return null;
  const facts: UntouchedFacts = {
    kind: row.kind,
    parentType: row.parent_type,
    databaseId: row.database_id,
    title: row.title ?? "",
    description: row.description ?? "",
    hasIcon: !!row.icon_json && row.icon_json !== "null",
    hasCover: !!row.cover_json && row.cover_json !== "null",
    locked: !!row.locked,
    archived: !!row.archived || !!row.deleted_permanently_at,
    isTemplate: row.is_template === 1,
    createdBy: row.created_by,
    createdAt: row.created_at,
    bodyBlank: storedBodyBlank(row.snapshot_json, row.plain_text),
    hasChildren: !!row.hasChildren,
    hasComments: !!row.hasComments,
    openedByOthers: !!row.openedByOthers,
    favorited: !!row.favorited,
    shared: !!row.shared,
    published: !!row.published,
    hasAccessRequests: !!row.hasAccessRequests,
    hasHistory: !!row.hasHistory,
    hasVersions: !!row.hasVersions,
    hasFiles: !!row.hasFiles,
    linkedFrom: !!row.linkedFrom,
    hasBlockRefs: !!row.hasBlockRefs,
    referenced: !!row.referenced,
  };
  return { row, facts };
}

/** The stored body is blank: no text, and every block an empty paragraph. Unreadable is not blank. */
export function storedBodyBlank(snapshotJson: string | null, plainText: string | null): boolean {
  if ((plainText ?? "").trim() !== "") return false;
  if (snapshotJson == null) return true;
  try {
    const blocks = JSON.parse(snapshotJson);
    return Array.isArray(blocks) && isBlankDocument(blocks);
  } catch {
    return false;
  }
}

export type DiscardResult =
  | { discarded: true; to: string }
  | {
      discarded: false;
      /** Why not: a rule reason, or "body:<why>" from the Durable Object, or "body-unproven". */
      reason:
        | UntouchedReason
        | "not-found"
        | "no-access"
        | "body-unproven"
        | "changed"
        | `body:${string}`;
    };

async function landingFor(row: FactsRow): Promise<string> {
  if (row.parent_type === "page" && row.parent_id) {
    const parent = await first<{ archived: number }>("SELECT archived FROM pages WHERE id = ?", [
      row.parent_id,
    ]);
    if (parent && !parent.archived) return `/${row.parent_id}`;
  }
  const ws = row.workspace_id
    ? await first<{ slug: string }>("SELECT slug FROM workspace WHERE id = ?", [row.workspace_id])
    : null;
  return ws?.slug ? workspacePath(ws.slug) : "/";
}

/**
 * Discards `pageId` if `user` made it recently and never used it; otherwise does nothing.
 * Safe to call for any page: it only ever acts on one that passes every check.
 */
export async function discardUntouchedPage(
  user: SessionUser,
  pageId: string,
  now = Date.now(),
): Promise<DiscardResult> {
  const level = await resolvePagePermission(user, pageId);
  if (!atLeast(level, "edit")) return { discarded: false, reason: "no-access" };
  const read = await discardFacts(pageId);
  if (!read) return { discarded: false, reason: "not-found" };
  const { row, facts } = read;
  const verdict = untouchedVerdict(facts, user.id, now);
  if (!verdict.ok) return { discarded: false, reason: verdict.reason };

  // The body: only the page's Durable Object knows about edits still on their way to D1.
  const body = await discardCheck(pageId, user.id);
  if (!body.ok)
    return {
      discarded: false,
      reason:
        body.reason === "unavailable" || !body.reason ? "body-unproven" : `body:${body.reason}`,
    };

  const at = nowIso();
  const conditions = [
    "pages.id = ?",
    "pages.archived = 0",
    "pages.deleted_permanently_at IS NULL",
    "pages.kind = 'page'",
    "pages.parent_type <> 'database'",
    "pages.database_id IS NULL",
    "pages.created_by = ?",
    "pages.locked = 0",
    "json_extract(pages.properties_cache_json, '$.__is_template') IS NOT 1",
    BLANK_TEXT("pages.title"),
    BLANK_TEXT("pages.description"),
    NO_JSON("pages.icon_json"),
    NO_JSON("pages.cover_json"),
    // The body row exactly as it was read (a later snapshot, even a blank one, is a no).
    row.doc_updated_at === null
      ? "NOT EXISTS (SELECT 1 FROM page_documents d WHERE d.page_id = pages.id)"
      : "EXISTS (SELECT 1 FROM page_documents d WHERE d.page_id = pages.id AND d.updated_at = ? AND COALESCE(d.plain_text, '') = '')",
    ...USED_KEYS.map((key) => `NOT (${USED[key]})`),
  ];
  const params: unknown[] = [pageId, user.id];
  if (row.doc_updated_at !== null) params.push(row.doc_updated_at);
  const db = raw();
  const [updated] = await db.batch([
    db
      .prepare(
        `UPDATE pages SET archived = 1, archived_at = ?, archived_by = ?, deleted_permanently_at = ?, updated_at = ?
         WHERE ${conditions.join("\n AND ")}`,
      )
      .bind(at, user.id, at, at, ...params),
    // Only once the page is gone: its "created" line in Updates, and its visits (Recents).
    db
      .prepare(
        `DELETE FROM activity WHERE page_id = ? AND kind = 'page.created'
           AND EXISTS (SELECT 1 FROM pages WHERE id = ? AND deleted_permanently_at = ? AND archived = 1)`,
      )
      .bind(pageId, pageId, at),
    db
      .prepare(
        `DELETE FROM page_visits WHERE page_id = ?
           AND EXISTS (SELECT 1 FROM pages WHERE id = ? AND deleted_permanently_at = ? AND archived = 1)`,
      )
      .bind(pageId, pageId, at),
  ]);
  if (!updated?.meta?.changes) {
    // Something changed after the first read: open the body to writes again.
    if (env().PAGE_DOC)
      await setPageArchived(pageId, false).catch((e) =>
        console.error("reopening a page that was not discarded failed", e),
      );
    return { discarded: false, reason: "changed" };
  }

  await enqueue({ type: "index_page", pageId });
  notifyPagesChanged(row.workspace_id, [pageId], [row.parent_id]);
  return { discarded: true, to: await landingFor(row) };
}

/** True when the row was discarded as unused (as opposed to trashed, or live). */
export const isDiscarded = (page: { archived: unknown; deletedPermanentlyAt?: string | null }) =>
  !!page.archived && !!page.deletedPermanentlyAt;

/** Reads the row afresh (not through the request's page cache). */
export async function isDiscardedPage(pageId: string): Promise<boolean> {
  const row = await first<{ archived: number; deleted_permanently_at: string | null }>(
    "SELECT archived, deleted_permanently_at FROM pages WHERE id = ?",
    [pageId],
  );
  return (
    !!row &&
    isDiscarded({ archived: row.archived, deletedPermanentlyAt: row.deleted_permanently_at })
  );
}

/** Whether a page patch puts anything into the page a person would miss. */
export function carriesContent(patch: {
  title?: string;
  description?: string;
  icon?: unknown;
  cover?: unknown;
}): boolean {
  const words = (text: string | undefined) => !!text && text.trim() !== "";
  return words(patch.title) || words(patch.description) || !!patch.icon || !!patch.cover;
}

/** Where someone landing on a discarded page goes instead: its parent page, or Home. */
export async function discardedLanding(pageId: string): Promise<string> {
  const row = await first<FactsRow>(
    "SELECT id, parent_type, parent_id, workspace_id FROM pages WHERE id = ?",
    [pageId],
  );
  return row ? landingFor(row) : "/";
}

/**
 * Brings a discarded page back, for a write that arrives after the discard (a title typed in
 * another tab in the same instant): the save wins, the page returns where it was.
 */
export async function reviveDiscarded(pageId: string): Promise<boolean> {
  const at = nowIso();
  const result = await raw()
    .prepare(
      `UPDATE pages SET archived = 0, archived_at = NULL, archived_by = NULL, deleted_permanently_at = NULL, updated_at = ?
       WHERE id = ? AND archived = 1 AND deleted_permanently_at IS NOT NULL`,
    )
    .bind(at, pageId)
    .run();
  if (!result.meta?.changes) return false;
  const row = await first<{ workspace_id: string | null; parent_id: string | null }>(
    "SELECT workspace_id, parent_id FROM pages WHERE id = ?",
    [pageId],
  );
  if (env().PAGE_DOC)
    waitUntil(
      setPageArchived(pageId, false).catch((e) => console.error("revive signal failed", e)),
    );
  await enqueue({ type: "index_page", pageId });
  notifyPagesChanged(row?.workspace_id, [pageId], [row?.parent_id]);
  return true;
}
