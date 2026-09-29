import type { SessionUser } from "../auth/session";
import { all, first, run } from "../db/client";
import { filterVisiblePageIds } from "../permissions/resolve";

export type SearchHit = {
  pageId: string;
  title: string;
  icon: any;
  snippet: string;
  teamspaceId: string | null;
  kind: "page" | "database";
  path: { id: string; title: string }[];
  lastEditedAt: string | null;
  createdBy: string | null;
  score: number;
};

const MARK_OPEN = "\u0001";
const MARK_CLOSE = "\u0002";

const escapeHtml = (text: string): string =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );

export const renderSnippet = (raw: string): string =>
  escapeHtml(raw ?? "")
    .replaceAll(MARK_OPEN, "<mark>")
    .replaceAll(MARK_CLOSE, "</mark>");

const escapeFts = (q: string): string =>
  q
    .replace(/["^*]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => `"${t}"*`)
    .join(" ");

export async function indexPage(pageId: string): Promise<void> {
  const page = await first<{
    title: string;
    archived: number;
    properties_cache_json: string | null;
  }>("SELECT title, archived, properties_cache_json FROM pages WHERE id = ?", [pageId]);
  if (!page) return await removeFromIndex(pageId);

  const doc = await first<{ plain_text: string }>(
    "SELECT plain_text FROM page_documents WHERE page_id = ?",
    [pageId],
  );

  let propertiesText = "";
  if (page.properties_cache_json) {
    try {
      const cache = JSON.parse(page.properties_cache_json) as Record<string, unknown>;
      propertiesText = Object.entries(cache)
        .filter(([k]) => !k.startsWith("__"))
        .map(([, v]) => (typeof v === "string" ? v : JSON.stringify(v ?? "")))
        .join(" ");
    } catch {
      propertiesText = "";
    }
  }

  const existing = await first<{ rowid: number }>(
    "SELECT rowid FROM search_rowmap WHERE page_id = ?",
    [pageId],
  );

  if (page.archived) {
    await removeFromIndex(pageId);
    return;
  }

  if (existing) {
    await run("DELETE FROM search_pages WHERE rowid = ?", [existing.rowid]);
    await run(
      "INSERT INTO search_pages(rowid, title, plain_text, properties_text) VALUES (?, ?, ?, ?)",
      [existing.rowid, page.title ?? "", doc?.plain_text ?? "", propertiesText],
    );
    return;
  }

  await run("INSERT INTO search_rowmap(page_id) VALUES (?)", [pageId]);
  const created = await first<{ rowid: number }>(
    "SELECT rowid FROM search_rowmap WHERE page_id = ?",
    [pageId],
  );
  if (!created) return;
  await run(
    "INSERT INTO search_pages(rowid, title, plain_text, properties_text) VALUES (?, ?, ?, ?)",
    [created.rowid, page.title ?? "", doc?.plain_text ?? "", propertiesText],
  );
}

export async function removeFromIndex(pageId: string): Promise<void> {
  const existing = await first<{ rowid: number }>(
    "SELECT rowid FROM search_rowmap WHERE page_id = ?",
    [pageId],
  );
  if (!existing) return;
  await run("DELETE FROM search_pages WHERE rowid = ?", [existing.rowid]);
  await run("DELETE FROM search_rowmap WHERE rowid = ?", [existing.rowid]);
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

export async function searchPages(
  options: SearchOptions,
): Promise<{ hits: SearchHit[]; nextOffset: number | null }> {
  const limit = Math.min(options.limit ?? 25, 100);
  const offset = options.offset ?? 0;
  const term = escapeFts(options.query.trim());
  if (!term) return { hits: [], nextOffset: null };

  const overfetch = limit * 3;
  const matchExpr = options.titleOnly ? `title : (${term})` : term;
  const conditions: string[] = ["p.archived = 0", "p.workspace_id = ?"];
  const params: unknown[] = [matchExpr, options.workspaceId];

  if (options.teamspaceId) {
    conditions.push("p.teamspace_id = ?");
    params.push(options.teamspaceId);
  }
  if (options.createdBy) {
    conditions.push("p.created_by = ?");
    params.push(options.createdBy);
  }
  if (options.kinds?.length) {
    conditions.push(`p.kind IN (${options.kinds.map(() => "?").join(",")})`);
    params.push(...options.kinds);
  }
  if (options.after) {
    conditions.push("p.updated_at >= ?");
    params.push(options.after);
  }

  const rows = await all<any>(
    `SELECT m.page_id, p.title, p.icon_json, p.kind, p.teamspace_id, p.last_edited_at, p.created_by,
            snippet(search_pages, 1, char(1), char(2), '…', 18) AS snippet,
            bm25(search_pages, 8.0, 1.0, 2.0) AS score
     FROM search_pages
     JOIN search_rowmap m ON m.rowid = search_pages.rowid
     JOIN pages p ON p.id = m.page_id
     WHERE search_pages MATCH ? AND ${conditions.join(" AND ")}
     ORDER BY score LIMIT ? OFFSET ?`,
    [...params, overfetch, offset],
  );

  const visible = await filterVisiblePageIds(
    options.user,
    rows.map((r) => r.page_id),
  );
  const filtered = rows.filter((r) => visible.has(r.page_id)).slice(0, limit);

  const hits: SearchHit[] = await Promise.all(
    filtered.map(async (r) => ({
      pageId: r.page_id,
      title: r.title || "Untitled",
      icon: r.icon_json ? JSON.parse(r.icon_json) : null,
      snippet: renderSnippet(r.snippet ?? ""),
      teamspaceId: r.teamspace_id,
      kind: r.kind,
      path: await breadcrumbPath(r.page_id),
      lastEditedAt: r.last_edited_at,
      createdBy: r.created_by,
      score: -Number(r.score ?? 0),
    })),
  );

  return {
    hits,
    nextOffset: rows.length >= overfetch ? offset + overfetch : null,
  };
}

async function breadcrumbPath(pageId: string): Promise<{ id: string; title: string }[]> {
  const path: { id: string; title: string }[] = [];
  let current = pageId;
  for (let i = 0; i < 8; i++) {
    const row = await first<{ parent_id: string | null; parent_type: string; title: string }>(
      "SELECT parent_id, parent_type, title FROM pages WHERE id = ?",
      [current],
    );
    if (!row?.parent_id || !["page", "database"].includes(row.parent_type)) break;
    const parent = await first<{ id: string; title: string }>(
      "SELECT id, title FROM pages WHERE id = ?",
      [row.parent_id],
    );
    if (!parent) break;
    path.unshift({ id: parent.id, title: parent.title || "Untitled" });
    current = parent.id;
  }
  return path;
}

export async function reindexAll(limit = 5000): Promise<number> {
  const rows = await all<{ id: string }>("SELECT id FROM pages WHERE archived = 0 LIMIT ?", [
    limit,
  ]);
  for (const r of rows) await indexPage(r.id);
  return rows.length;
}
