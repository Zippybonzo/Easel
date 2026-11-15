import type { SessionUser } from "../auth/session";
import { waitUntil } from "../cf";
import { all, raw } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import type { WorkspaceRole } from "../db/schema";
import { filterVisiblePageIds } from "../permissions/resolve";
import { getMembership, getWorkspaceById, isUsable } from "../tenancy/workspaces";
import { forgivesTypos, rankByTypos } from "./fuzzy";

export type SearchHit = {
  pageId: string;
  title: string;
  /** For a page with no title: its first line, shown muted in its place (see `PageTitle`). */
  firstLine?: string;
  icon: any;
  snippet: string;
  teamspaceId: string | null;
  kind: "page" | "database" | "base";
  /** A page inside a database. */
  row: boolean;
  path: BreadcrumbStep[];
  lastEditedAt: string | null;
  lastEditedBy: string | null;
  createdAt: string | null;
  createdBy: string | null;
  score: number;
  /** Found by its title despite a typo, not by full-text search. */
  similar?: boolean;
};

/**
 * An ancestor in a result's breadcrumb. An untitled one keeps "Untitled" as its title (for
 * callers that only read that) and carries its first line, which `PageTitle` shows instead.
 */
export type BreadcrumbStep = { id: string; title: string; firstLine?: string };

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

type D1 = ReturnType<typeof raw>;

const indexStatements = (d1: D1, pageId: string, page: PageIndexRow & { workspace_id: string }) => [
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
];

export async function indexPage(pageId: string): Promise<void> {
  await indexPages([pageId]);
}

/** Indexes (or drops from the index) each page, a slice of pages per round trip. */
export async function indexPages(pageIds: string[]): Promise<void> {
  for (const slice of chunked([...new Set(pageIds)], 25)) {
    const rows = await all<PageIndexRow & { id: string }>(
      `SELECT p.id, p.workspace_id, p.title, p.archived, p.properties_cache_json, d.plain_text
       FROM pages p LEFT JOIN page_documents d ON d.page_id = p.id
       WHERE p.id IN (${placeholders(slice)})`,
      slice,
    );
    const live = new Map<string, PageIndexRow & { workspace_id: string }>();
    for (const row of rows)
      if (!row.archived && row.workspace_id)
        live.set(row.id, row as PageIndexRow & { workspace_id: string });
    const gone = slice.filter((id) => !live.has(id));
    if (gone.length) await removePagesFromIndex(gone);
    if (!live.size) continue;
    const d1 = raw();
    await d1.batch([...live].flatMap(([id, page]) => indexStatements(d1, id, page)));
  }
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

/**
 * Pages the queue never indexed (a send that failed, a page made while the queue was down) are
 * missing from search for good. Searching a workspace quietly indexes a batch of them, at most
 * once every few minutes per workspace and isolate, after the response has gone.
 */
const HEAL_BATCH = 100;
const HEAL_EVERY_MS = 5 * 60_000;
const healedAt = new Map<string, number>();

export async function indexMissingPages(workspaceId: string, limit = HEAL_BATCH): Promise<number> {
  const rows = await all<{ id: string }>(
    `SELECT p.id FROM pages p
     WHERE p.workspace_id = ? AND p.archived = 0
       AND NOT EXISTS (SELECT 1 FROM search_rowmap m WHERE m.page_id = p.id)
     LIMIT ?`,
    [workspaceId, limit],
  );
  await indexPages(rows.map((r) => r.id));
  return rows.length;
}

function healIndexSoon(workspaceId: string): void {
  const now = Date.now();
  if ((healedAt.get(workspaceId) ?? 0) > now - HEAL_EVERY_MS) return;
  if (healedAt.size > 1000) healedAt.clear();
  healedAt.set(workspaceId, now);
  waitUntil(
    indexMissingPages(workspaceId)
      .then((count) => {
        // A full batch means there are more: the next search carries on.
        if (count === HEAL_BATCH) healedAt.delete(workspaceId);
      })
      .catch((e) => console.error("search index heal", e)),
  );
}

export type SearchSort = "relevance" | "edited" | "created";
/** "page" is a page outside a database, "row" a page inside one. */
export type SearchKind = "page" | "row" | "database" | "base";

export type SearchOptions = {
  query: string;
  user: SessionUser | null;
  workspaceId: string;
  teamspaceId?: string | null;
  /** Only pages outside every teamspace (Private, and what is shared from someone's Private). */
  privateOnly?: boolean;
  /** Only this page and what is inside it. */
  withinPageId?: string | null;
  createdBy?: string | null;
  /** The last editor, or the creator of a page nobody has edited since. */
  editedBy?: string | null;
  /** Older callers: any of these page kinds (a "page" here includes database rows). */
  kinds?: ("page" | "database" | "base")[];
  kind?: SearchKind | null;
  titleOnly?: boolean;
  after?: string | null;
  before?: string | null;
  /** Only the viewer's favourites. */
  favorites?: boolean;
  /** Only pages shared with the viewer by name that someone else created. */
  shared?: boolean;
  limit?: number;
  offset?: number;
  sort?: SearchSort;
  /** With few full-text results, add titles that match despite a typo (`similar`). */
  typos?: boolean;
  /** Also count what the viewer can open by kind (see `SearchCounts`). */
  counts?: boolean;
};

/**
 * How many results the viewer can open, by kind, ignoring the kind filter so every tab can show
 * its number. Counting stops at `COUNT_CAP` matches (`capped`), so it stays one cheap query.
 */
export type SearchCounts = {
  all: number;
  page: number;
  row: number;
  database: number;
  base: number;
  capped: boolean;
};

const ORDER_BY: Record<SearchSort, string> = {
  relevance: "score, m.rowid",
  edited: "COALESCE(p.last_edited_at, p.created_at) DESC, m.rowid",
  created: "p.created_at DESC, m.rowid",
};

/** With no words to rank by, "best match" lists the most recently edited first. */
const BROWSE_ORDER_BY: Record<SearchSort, string> = {
  relevance: "COALESCE(p.last_edited_at, p.created_at) DESC, p.id",
  edited: "COALESCE(p.last_edited_at, p.created_at) DESC, p.id",
  created: "p.created_at DESC, p.id",
};

/** Fewer full-text results than this and typo-tolerant title matches join them. */
const TYPO_THRESHOLD = 5;
const TYPO_SCAN = 2000;
const TYPO_LIMIT = 8;
export const COUNT_CAP = 100;
const MAX_WITHIN_DEPTH = 32;

type SearchRow = {
  page_id: string;
  title: string;
  first_line: string | null;
  icon_json: string | null;
  kind: "page" | "database" | "base";
  parent_type: string;
  teamspace_id: string | null;
  last_edited_at: string | null;
  last_edited_by: string | null;
  created_at: string | null;
  created_by: string | null;
  snippet: string | null;
  score: number;
};

const ROW_COLUMNS = `p.title, p.first_line, p.icon_json, p.kind, p.parent_type, p.teamspace_id,
            p.last_edited_at, p.last_edited_by, p.created_at, p.created_by`;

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

const KIND_CONDITION: Record<SearchKind, string> = {
  page: "p.kind = 'page' AND p.parent_type != 'database'",
  row: "p.kind = 'page' AND p.parent_type = 'database'",
  database: "p.kind = 'database'",
  base: "p.kind = 'base'",
};

export const isSearchKind = (value: unknown): value is SearchKind =>
  value === "page" || value === "row" || value === "database" || value === "base";

/**
 * The SQL for every filter except the words, over `pages p`. Each one only narrows; whatever
 * passes is still checked page by page against the viewer's permissions.
 */
export function filterConditions(
  options: SearchOptions,
  { withKind = true }: { withKind?: boolean } = {},
): { conditions: string[]; params: unknown[] } {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (options.teamspaceId) {
    conditions.push("p.teamspace_id = ?");
    params.push(options.teamspaceId);
  } else if (options.privateOnly) {
    // An agent's own page has no teamspace either, but it is no one's private page.
    conditions.push("p.teamspace_id IS NULL AND p.parent_type <> 'agent'");
  }
  if (options.withinPageId) {
    conditions.push(
      `p.id IN (WITH RECURSIVE inside(id, depth) AS (
         SELECT ?, 0
         UNION ALL
         SELECT c.id, inside.depth + 1 FROM pages c JOIN inside ON c.parent_id = inside.id
         WHERE c.workspace_id = ? AND c.archived = 0 AND inside.depth < ${MAX_WITHIN_DEPTH}
       ) SELECT id FROM inside)`,
    );
    params.push(options.withinPageId, options.workspaceId);
  }
  if (options.createdBy) {
    conditions.push("p.created_by = ?");
    params.push(options.createdBy);
  }
  if (options.editedBy) {
    conditions.push("COALESCE(p.last_edited_by, p.created_by) = ?");
    params.push(options.editedBy);
  }
  if (withKind) {
    if (options.kind && isSearchKind(options.kind)) conditions.push(KIND_CONDITION[options.kind]);
    else {
      const kinds = (options.kinds ?? []).filter(
        (k) => k === "page" || k === "database" || k === "base",
      );
      if (kinds.length) {
        conditions.push(`p.kind IN (${placeholders(kinds)})`);
        params.push(...kinds);
      }
    }
  }
  if (options.after) {
    conditions.push("COALESCE(p.last_edited_at, p.created_at) >= ?");
    params.push(options.after);
  }
  if (options.before) {
    conditions.push("COALESCE(p.last_edited_at, p.created_at) < ?");
    params.push(options.before);
  }
  const viewer = options.user?.id ?? "";
  if (options.favorites) {
    conditions.push(
      "EXISTS (SELECT 1 FROM page_favorites f WHERE f.page_id = p.id AND f.user_id = ?)",
    );
    params.push(viewer);
  }
  if (options.shared) {
    conditions.push(
      `COALESCE(p.created_by, '') != ? AND EXISTS (SELECT 1 FROM page_shares s
         WHERE s.page_id = p.id AND s.subject_type = 'user' AND s.subject_id = ?)`,
    );
    params.push(viewer, viewer);
  }
  return { conditions, params };
}

/** Whether a search with no words still narrows enough to list pages ("browse"). */
export const narrowsWithoutWords = (options: SearchOptions): boolean =>
  filterConditions(options).conditions.length > 0;

const toHit = (
  r: SearchRow,
  paths: Map<string, BreadcrumbStep[]>,
  extra: Partial<SearchHit> = {},
): SearchHit => ({
  pageId: r.page_id,
  title: r.title || "Untitled",
  firstLine: r.title?.trim() ? undefined : r.first_line || undefined,
  icon: r.icon_json ? JSON.parse(r.icon_json) : null,
  snippet: "",
  teamspaceId: r.teamspace_id,
  kind: r.kind,
  row: r.kind === "page" && r.parent_type === "database",
  path: paths.get(r.page_id) ?? [],
  lastEditedAt: r.last_edited_at,
  lastEditedBy: r.last_edited_by,
  createdAt: r.created_at,
  createdBy: r.created_by,
  score: 0,
  ...extra,
});

/** Reads `sql` page by page until `limit` rows the viewer can open turn up (or it runs out). */
async function takeVisible(
  sql: string,
  params: unknown[],
  options: { user: SessionUser | null; limit: number; offset: number },
  known: Map<string, boolean>,
): Promise<{ taken: SearchRow[]; more: boolean; cursor: number }> {
  const overfetch = options.limit * 3;
  const taken: SearchRow[] = [];
  let cursor = options.offset;
  let more = false;
  for (let round = 0; round < MAX_ROUNDS && taken.length < options.limit; round++) {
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
      if (taken.length === options.limit) break;
    }
    cursor += consumed;
    more = consumed < rows.length || rows.length === overfetch;
    if (!more) break;
  }
  return { taken, more, cursor };
}

export async function searchPages(
  options: SearchOptions,
): Promise<{ hits: SearchHit[]; nextOffset: number | null; counts?: SearchCounts }> {
  const limit = Math.max(1, Math.min(Math.trunc(options.limit ?? 25) || 25, 100));
  const offset = Math.max(0, Math.trunc(options.offset ?? 0) || 0);
  const terms = escapeFts(options.query.trim());
  const browse = !terms;
  if (browse && !narrowsWithoutWords(options)) return { hits: [], nextOffset: null };

  const role = await viewerRole(options.user, options.workspaceId);
  if (!role) return { hits: [], nextOffset: null };
  healIndexSoon(options.workspaceId);

  const filter = filterConditions(options);
  const known = new Map<string, boolean>();
  let sql: string;
  let params: unknown[];
  if (browse) {
    sql = `SELECT p.id AS page_id, ${ROW_COLUMNS}, NULL AS snippet, 0 AS score
     FROM pages p
     WHERE p.workspace_id = ? AND p.archived = 0${filter.conditions.map((c) => ` AND ${c}`).join("")}
     ORDER BY ${BROWSE_ORDER_BY[options.sort ?? "relevance"] ?? BROWSE_ORDER_BY.relevance} LIMIT ? OFFSET ?`;
    params = [options.workspaceId, ...filter.params];
  } else {
    const match = buildMatch(
      options.workspaceId,
      terms,
      options.titleOnly ? "title" : role === "guest" ? "text" : "all",
    );
    sql = `SELECT m.page_id, ${ROW_COLUMNS},
            snippet(search_fts, 2, char(1), char(2), '…', 18) AS snippet,
            bm25(search_fts, 0.0, 8.0, 1.0, 2.0) AS score
     FROM search_fts
     JOIN search_rowmap m ON m.rowid = search_fts.rowid
     JOIN pages p ON p.id = m.page_id
     WHERE search_fts MATCH ? AND p.archived = 0 AND p.workspace_id = ? AND m.workspace_id = ?${filter.conditions.map((c) => ` AND ${c}`).join("")}
     ORDER BY ${ORDER_BY[options.sort ?? "relevance"] ?? ORDER_BY.relevance} LIMIT ? OFFSET ?`;
    params = [match, options.workspaceId, options.workspaceId, ...filter.params];
  }

  const [{ taken, more, cursor }, counts] = await Promise.all([
    takeVisible(sql, params, { user: options.user, limit, offset }, known),
    options.counts && offset === 0 ? countByKind(options, role, terms) : undefined,
  ]);

  const similar =
    !browse &&
    options.typos &&
    offset === 0 &&
    taken.length < TYPO_THRESHOLD &&
    forgivesTypos(options.query)
      ? await similarTitles(options, filter.conditions, filter.params, taken, known)
      : [];
  const paths = await breadcrumbPaths(
    options.user,
    options.workspaceId,
    [...taken, ...similar].map((r) => r.page_id),
    known,
  );
  const hits: SearchHit[] = taken.map((r) =>
    toHit(r, paths, {
      snippet: renderSnippet(r.snippet ?? ""),
      score: -Number(r.score ?? 0),
    }),
  );
  const similarHits = similar.map((r) => toHit(r, paths, { similar: true }));

  return {
    hits: [...hits, ...similarHits],
    nextOffset: more ? cursor : null,
    ...(counts ? { counts } : {}),
  };
}

/** Matches the viewer can open, by kind, up to `COUNT_CAP` (every other filter applies). */
async function countByKind(
  options: SearchOptions,
  role: WorkspaceRole,
  terms: string,
): Promise<SearchCounts> {
  const filter = filterConditions(options, { withKind: false });
  const where = filter.conditions.map((c) => ` AND ${c}`).join("");
  const rows = terms
    ? await all<{ page_id: string; kind: string; parent_type: string }>(
        `SELECT m.page_id, p.kind, p.parent_type
         FROM search_fts
         JOIN search_rowmap m ON m.rowid = search_fts.rowid
         JOIN pages p ON p.id = m.page_id
         WHERE search_fts MATCH ? AND p.archived = 0 AND p.workspace_id = ? AND m.workspace_id = ?${where}
         LIMIT ?`,
        [
          buildMatch(
            options.workspaceId,
            terms,
            options.titleOnly ? "title" : role === "guest" ? "text" : "all",
          ),
          options.workspaceId,
          options.workspaceId,
          ...filter.params,
          COUNT_CAP + 1,
        ],
      )
    : await all<{ page_id: string; kind: string; parent_type: string }>(
        `SELECT p.id AS page_id, p.kind, p.parent_type FROM pages p
         WHERE p.workspace_id = ? AND p.archived = 0${where}
         ORDER BY COALESCE(p.last_edited_at, p.created_at) DESC LIMIT ?`,
        [options.workspaceId, ...filter.params, COUNT_CAP + 1],
      );
  const capped = rows.length > COUNT_CAP;
  const scanned = rows.slice(0, COUNT_CAP);
  const visible = await filterVisiblePageIds(
    options.user,
    scanned.map((r) => r.page_id),
  );
  const counts: SearchCounts = { all: 0, page: 0, row: 0, database: 0, base: 0, capped };
  for (const r of scanned) {
    if (!visible.has(r.page_id)) continue;
    counts.all++;
    if (r.kind === "page") counts[r.parent_type === "database" ? "row" : "page"]++;
    else if (r.kind === "database" || r.kind === "base") counts[r.kind]++;
  }
  return counts;
}

/**
 * Titles that match the query despite a typo ("meetnig" for "Meeting notes"), under the same
 * filters, among the most recently edited pages; only pages the viewer can open, and none
 * that full-text search already found.
 */
async function similarTitles(
  options: SearchOptions,
  conditions: string[],
  params: unknown[],
  taken: SearchRow[],
  known: Map<string, boolean>,
): Promise<SearchRow[]> {
  const found = new Set(taken.map((r) => r.page_id));
  const rows = await all<SearchRow>(
    `SELECT p.id AS page_id, ${ROW_COLUMNS}, NULL AS snippet, 0 AS score
     FROM pages p
     WHERE p.workspace_id = ? AND p.archived = 0 AND p.title IS NOT NULL AND p.title != ''${conditions.map((c) => ` AND ${c}`).join("")}
     ORDER BY COALESCE(p.last_edited_at, p.created_at) DESC LIMIT ?`,
    [options.workspaceId, ...params, TYPO_SCAN],
  );
  const ranked = rankByTypos(
    rows.filter((r) => !found.has(r.page_id)),
    options.query,
    TYPO_LIMIT * 4,
  );
  if (!ranked.length) return [];
  const visible = await filterVisiblePageIds(
    options.user,
    ranked.map((r) => r.page_id),
  );
  for (const r of ranked) known.set(r.page_id, visible.has(r.page_id));
  return ranked.filter((r) => visible.has(r.page_id)).slice(0, TYPO_LIMIT);
}

type Ancestor = {
  start: string;
  id: string;
  title: string;
  first_line: string | null;
  depth: number;
};

export async function breadcrumbPaths(
  user: SessionUser | null,
  workspaceId: string,
  pageIds: string[],
  known: Map<string, boolean> = new Map(),
): Promise<Map<string, BreadcrumbStep[]>> {
  const out = new Map<string, BreadcrumbStep[]>();
  const ancestors: Ancestor[] = [];
  for (const slice of chunked([...new Set(pageIds)], 60))
    ancestors.push(
      ...(await all<Ancestor>(
        `WITH RECURSIVE chain(start, id, title, first_line, parent_id, parent_type, depth) AS (
           SELECT id, id, title, first_line, parent_id, parent_type, 0 FROM pages
           WHERE workspace_id = ? AND id IN (${placeholders(slice)})
           UNION ALL
           SELECT chain.start, p.id, p.title, p.first_line, p.parent_id, p.parent_type, chain.depth + 1
           FROM chain JOIN pages p ON p.id = chain.parent_id
           WHERE chain.parent_type IN ('page','database') AND chain.depth < ${MAX_BREADCRUMB_DEPTH}
             AND p.workspace_id = ?
         )
         SELECT start, id, title, first_line, depth FROM chain WHERE depth > 0 ORDER BY start, depth`,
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
    const path: BreadcrumbStep[] = [];
    for (const a of chain) {
      if (!isVisible(a.id)) break;
      path.unshift({
        id: a.id,
        title: a.title || "Untitled",
        ...(a.title?.trim() || !a.first_line ? {} : { firstLine: a.first_line }),
      });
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
