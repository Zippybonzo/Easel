import type { SessionUser } from "../auth/session";
import { all, first, raw } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import type { WorkspaceRole } from "../db/schema";
import { filterVisiblePageIds } from "../permissions/resolve";
import { getMembership, getWorkspaceById, isUsable } from "../tenancy/workspaces";

export type SearchHit = {
  pageId: string;
  title: string;
  icon: any;
  snippet: string;
  teamspaceId: string | null;
  kind: "page" | "database" | "base";
  path: { id: string; title: string }[];
  lastEditedAt: string | null;
  createdBy: string | null;
  score: number;
};

const MARK_OPEN = "\u0001";
const MARK_CLOSE = "\u0002";
const MAX_ROUNDS = 4;
const MAX_BREADCRUMB_DEPTH = 8;

const escapeHtml = (text: string): string =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );

export const renderSnippet = (text: string): string =>
  escapeHtml(text ?? "")
    .replaceAll(MARK_OPEN, "<mark>")
    .replaceAll(MARK_CLOSE, "</mark>");

const ftsString = (text: string): string => `"${text.replaceAll('"', '""')}"`;

export const workspaceToken = (workspaceId: string): string => `w${workspaceId.toLowerCase()}`;

export const escapeFts = (q: string): string =>
  q
    .replace(/["^*]/g, " ")
    .split(/\s+/)
    .filter((t) => /[\p{L}\p{N}]/u.test(t))
    .map((t) => `${ftsString(t)}*`)
    .join(" ");

export function buildMatch(
  workspaceId: string,
  terms: string,
  columns: "title" | "text" | "all",
): string {
  const scope = `ws : ${ftsString(workspaceToken(workspaceId))}`;
  const filter =
    columns === "title"
      ? "title"
      : columns === "text"
        ? "{title plain_text}"
        : "{title plain_text properties_text}";
  return `${scope} AND ${filter} : (${terms})`;
}

type PageIndexRow = {
  workspace_id: string | null;
  title: string | null;
  archived: number;
  properties_cache_json: string | null;
  plain_text: string | null;
};

function propertiesText(json: string | null): string {
  if (!json) return "";
  try {
    const cache = JSON.parse(json) as Record<string, unknown>;
    return Object.entries(cache)
      .filter(([k]) => !k.startsWith("__"))
      .map(([, v]) => (typeof v === "string" ? v : JSON.stringify(v ?? "")))
      .join(" ");
  } catch {
    return "";
  }
}

export async function indexPage(pageId: string): Promise<void> {
  const page = await first<PageIndexRow>(
    `SELECT p.workspace_id, p.title, p.archived, p.properties_cache_json, d.plain_text
     FROM pages p LEFT JOIN page_documents d ON d.page_id = p.id WHERE p.id = ?`,
    [pageId],
  );
  if (!page || page.archived || !page.workspace_id) return await removeFromIndex(pageId);

  const d1 = raw();
  await d1.batch([
    d1
      .prepare(
        `INSERT INTO search_rowmap (page_id, workspace_id) VALUES (?, ?)
         ON CONFLICT(page_id) DO UPDATE SET workspace_id = excluded.workspace_id`,
      )
      .bind(pageId, page.workspace_id),
    d1
      .prepare(
        "DELETE FROM search_fts WHERE rowid = (SELECT rowid FROM search_rowmap WHERE page_id = ?)",
      )
      .bind(pageId),
    d1
      .prepare(
        `INSERT INTO search_fts (rowid, ws, title, plain_text, properties_text)
         SELECT rowid, ?, ?, ?, ? FROM search_rowmap WHERE page_id = ?`,
      )
      .bind(
        workspaceToken(page.workspace_id),
        page.title ?? "",
        page.plain_text ?? "",
        propertiesText(page.properties_cache_json),
        pageId,
      ),
  ]);
}

export async function removeFromIndex(pageId: string): Promise<void> {
  await removePagesFromIndex([pageId]);
}

export async function removePagesFromIndex(pageIds: string[]): Promise<void> {
  const d1 = raw();
  for (const slice of chunked([...new Set(pageIds)])) {
    const slots = placeholders(slice);
    await d1.batch([
      d1
        .prepare(
          `DELETE FROM search_fts WHERE rowid IN (SELECT rowid FROM search_rowmap WHERE page_id IN (${slots}))`,
        )
        .bind(...slice),
      d1.prepare(`DELETE FROM search_rowmap WHERE page_id IN (${slots})`).bind(...slice),
    ]);
  }
}

export async function sweepOrphanedIndex(): Promise<number> {
  const d1 = raw();
  const [, orphaned] = await d1.batch([
    d1.prepare(
      "DELETE FROM search_fts WHERE rowid IN (SELECT rowid FROM search_rowmap WHERE page_id NOT IN (SELECT id FROM pages))",
    ),
    d1.prepare("DELETE FROM search_rowmap WHERE page_id NOT IN (SELECT id FROM pages)"),
    d1.prepare("DELETE FROM search_fts WHERE rowid NOT IN (SELECT rowid FROM search_rowmap)"),
  ]);
  return orphaned?.meta?.changes ?? 0;
}

export type SearchOptions = {
  query: string;
  user: SessionUser | null;
  workspaceId: string;
  teamspaceId?: string | null;
  createdBy?: string | null;
  kinds?: ("page" | "database")[];
  titleOnly?: boolean;
  after?: string | null;
  limit?: number;
  offset?: number;
};

type SearchRow = {
  page_id: string;
  title: string;
  icon_json: string | null;
  kind: "page" | "database" | "base";
  teamspace_id: string | null;
  last_edited_at: string | null;
  created_by: string | null;
  snippet: string | null;
  score: number;
};

async function viewerRole(
  user: Pick<SessionUser, "id"> | null,
  workspaceId: string,
): Promise<WorkspaceRole | null> {
  if (!user) return null;
  const workspace = await getWorkspaceById(workspaceId);
  if (!workspace || !isUsable(workspace)) return null;
  const membership = await getMembership(workspaceId, user.id);
  return membership?.status === "active" ? membership.role : null;
}

export async function searchPages(
  options: SearchOptions,
): Promise<{ hits: SearchHit[]; nextOffset: number | null }> {
  const limit = Math.max(1, Math.min(Math.trunc(options.limit ?? 25) || 25, 100));
  const offset = Math.max(0, Math.trunc(options.offset ?? 0) || 0);
  const terms = escapeFts(options.query.trim());
  if (!terms) return { hits: [], nextOffset: null };

  const role = await viewerRole(options.user, options.workspaceId);
  if (!role) return { hits: [], nextOffset: null };

  const match = buildMatch(
    options.workspaceId,
    terms,
    options.titleOnly ? "title" : role === "guest" ? "text" : "all",
  );
  const conditions: string[] = ["p.archived = 0", "p.workspace_id = ?", "m.workspace_id = ?"];
  const params: unknown[] = [match, options.workspaceId, options.workspaceId];
  if (options.teamspaceId) {
    conditions.push("p.teamspace_id = ?");
    params.push(options.teamspaceId);
  }
  if (options.createdBy) {
    conditions.push("p.created_by = ?");
    params.push(options.createdBy);
  }
  const kinds = (options.kinds ?? []).filter((k) => k === "page" || k === "database");
  if (kinds.length) {
    conditions.push(`p.kind IN (${placeholders(kinds)})`);
    params.push(...kinds);
  }
  if (options.after) {
    conditions.push("p.updated_at >= ?");
    params.push(options.after);
  }

  const overfetch = limit * 3;
  const sql = `SELECT m.page_id, p.title, p.icon_json, p.kind, p.teamspace_id, p.last_edited_at, p.created_by,
            snippet(search_fts, 2, char(1), char(2), '…', 18) AS snippet,
            bm25(search_fts, 0.0, 8.0, 1.0, 2.0) AS score
     FROM search_fts
     JOIN search_rowmap m ON m.rowid = search_fts.rowid
     JOIN pages p ON p.id = m.page_id
     WHERE search_fts MATCH ? AND ${conditions.join(" AND ")}
     ORDER BY score, m.rowid LIMIT ? OFFSET ?`;

  const taken: SearchRow[] = [];
  const known = new Map<string, boolean>();
  let cursor = offset;
  let more = false;
  for (let round = 0; round < MAX_ROUNDS && taken.length < limit; round++) {
    const rows = await all<SearchRow>(sql, [...params, overfetch, cursor]);
    const visible = await filterVisiblePageIds(
      options.user,
      rows.map((r) => r.page_id),
    );
    let consumed = 0;
    for (const row of rows) {
      known.set(row.page_id, visible.has(row.page_id));
      consumed++;
      if (visible.has(row.page_id)) taken.push(row);
      if (taken.length === limit) break;
    }
    cursor += consumed;
    more = consumed < rows.length || rows.length === overfetch;
    if (!more) break;
  }

  const paths = await breadcrumbPaths(
    options.user,
    options.workspaceId,
    taken.map((r) => r.page_id),
    known,
  );
  const hits: SearchHit[] = taken.map((r) => ({
    pageId: r.page_id,
    title: r.title || "Untitled",
    icon: r.icon_json ? JSON.parse(r.icon_json) : null,
    snippet: renderSnippet(r.snippet ?? ""),
    teamspaceId: r.teamspace_id,
    kind: r.kind,
    path: paths.get(r.page_id) ?? [],
    lastEditedAt: r.last_edited_at,
    createdBy: r.created_by,
    score: -Number(r.score ?? 0),
  }));

  return { hits, nextOffset: more ? cursor : null };
}

type Ancestor = { start: string; id: string; title: string; depth: number };

export async function breadcrumbPaths(
  user: SessionUser | null,
  workspaceId: string,
  pageIds: string[],
  known: Map<string, boolean> = new Map(),
): Promise<Map<string, { id: string; title: string }[]>> {
  const out = new Map<string, { id: string; title: string }[]>();
  const ancestors: Ancestor[] = [];
  for (const slice of chunked([...new Set(pageIds)], 60))
    ancestors.push(
      ...(await all<Ancestor>(
        `WITH RECURSIVE chain(start, id, title, parent_id, parent_type, depth) AS (
           SELECT id, id, title, parent_id, parent_type, 0 FROM pages
           WHERE workspace_id = ? AND id IN (${placeholders(slice)})
           UNION ALL
           SELECT chain.start, p.id, p.title, p.parent_id, p.parent_type, chain.depth + 1
           FROM chain JOIN pages p ON p.id = chain.parent_id
           WHERE chain.parent_type IN ('page','database') AND chain.depth < ${MAX_BREADCRUMB_DEPTH}
             AND p.workspace_id = ?
         )
         SELECT start, id, title, depth FROM chain WHERE depth > 0 ORDER BY start, depth`,
        [workspaceId, ...slice, workspaceId],
      )),
    );
  const unresolved = [...new Set(ancestors.map((a) => a.id))].filter((id) => !known.has(id));
  const resolved = unresolved.length
    ? await filterVisiblePageIds(user, unresolved)
    : new Set<string>();
  const isVisible = (id: string) => known.get(id) ?? resolved.has(id);
  const byStart = new Map<string, Ancestor[]>();
  for (const a of ancestors) byStart.set(a.start, [...(byStart.get(a.start) ?? []), a]);
  for (const [start, chain] of byStart) {
    const path: { id: string; title: string }[] = [];
    for (const a of chain) {
      if (!isVisible(a.id)) break;
      path.unshift({ id: a.id, title: a.title || "Untitled" });
    }
    out.set(start, path);
  }
  return out;
}

export async function reindexWorkspace(
  workspaceId: string,
  options: { afterId?: string | null; limit?: number } = {},
): Promise<{ indexed: number; lastId: string | null }> {
  const rows = await all<{ id: string }>(
    "SELECT id FROM pages WHERE workspace_id = ? AND archived = 0 AND id > ? ORDER BY id LIMIT ?",
    [workspaceId, options.afterId ?? "", options.limit ?? 500],
  );
  for (const r of rows) await indexPage(r.id);
  return { indexed: rows.length, lastId: rows.at(-1)?.id ?? null };
}
