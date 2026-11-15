import { propertyType } from "@/database/properties/registry";
import type { FilterCondition, PropertyDTO, RowDTO, SortSpec } from "@/database/types";
import { inlineToPlain } from "@/lib/rich-text";
import { all } from "../../../db/client";
import { listComments } from "../../../db/queries/comments";
import { loadProperties } from "../../../db/queries/database";
import { pageChildren, recentPages } from "../../../db/queries/pages";
import { loadRows, queryRows } from "../../../db/queries/rows";
import { listVersions, versionDetail } from "../../../db/queries/versions";
import type { Block } from "../../../export/markdown";
import { collectSyncedRefs } from "../../../export/synced";
import { filterVisiblePageIds } from "../../../permissions";
import { breadcrumbPaths, searchPages } from "../../../search";
import type { AgentTool, ToolContext } from "../types";
import {
  ToolError,
  canReachPage,
  hitAllowed,
  iconText,
  inScope,
  loadPageRef,
  pageUrl,
  requirePageAccess,
} from "./access";
import { blocksForModel, pageBlocks, window } from "./content";
import { HIDDEN_CELL, agentLookup } from "./lookup";

/**
 * The tools that look: search, read a page, list pages, query a database, read comments and
 * version history. Results are compact JSON or markdown; every page id is checked against the
 * person's access before anything about it is returned.
 */

const str = (v: unknown, max = 500): string =>
  typeof v === "string" ? v.trim().slice(0, max) : "";
const int = (v: unknown, fallback: number, min: number, max: number): number => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.trunc(n))) : fallback;
};
const quote = (s: string) => `“${s.length > 48 ? `${s.slice(0, 46)}…` : s}”`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const stripMarks = (html: string) =>
  html
    .replace(/<\/?mark>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

function cite(ctx: ToolContext, page: { id: string; title: string; icon?: unknown }): number {
  return ctx.cite?.({ pageId: page.id, title: page.title, icon: page.icon }) ?? 0;
}

// ---------------------------------------------------------------------------------------------

export const searchTool: AgentTool = {
  name: "search",
  description:
    "Full-text search over the pages, databases and rows this person can open. Returns each match's id, title, where it lives and a snippet, plus a citation number `n`. Search before answering anything about the workspace; try a second, different query if the first finds nothing useful.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "Words to look for. Short and specific works best." },
      limit: { type: "integer", minimum: 1, maximum: 10, description: "Default 6." },
    },
    required: ["query"],
    additionalProperties: false,
  },
  kind: "read",
  label: (args) => `Searching for ${quote(str(args.query, 80) || "pages")}`,
  async run(args, ctx) {
    const query = str(args.query, 200);
    if (!query) throw new ToolError("Give a query to search for.");
    const limit = int(args.limit, 6, 1, 10);
    const { hits } = await searchPages({
      query,
      user: ctx.actor.user,
      workspaceId: ctx.workspaceId,
      limit: limit + 4,
      typos: true,
    });
    const allowed = [];
    for (const hit of hits) {
      if (allowed.length >= limit) break;
      if (await hitAllowed(ctx, hit)) allowed.push(hit);
    }
    if (!allowed.length)
      return {
        content: `No pages match ${quote(query)}. Try other words, or a broader query.`,
        detail: "No matches",
      };
    const results = allowed.map((hit) => ({
      n: cite(ctx, { id: hit.pageId, title: hit.title || "Untitled", icon: iconText(hit.icon) }),
      id: hit.pageId,
      title: hit.title || hit.firstLine || "Untitled",
      kind: hit.kind === "page" && hit.row ? "row" : hit.kind,
      // A base has no body to read: read_page can't open one.
      hint: hit.kind === "base" ? "a base: use read_base" : undefined,
      path: hit.path.map((step) => step.title).join(" / ") || undefined,
      snippet: stripMarks(hit.snippet ?? "").slice(0, 280) || undefined,
      edited: hit.lastEditedAt?.slice(0, 10) ?? undefined,
    }));
    return {
      content: JSON.stringify(results),
      detail: plural(results.length, "page"),
    };
  },
};

// ---------------------------------------------------------------------------------------------

async function rowProperties(
  pageId: string,
  databaseId: string,
  ctx: ToolContext,
): Promise<string> {
  const props = await loadProperties(databaseId);
  const row = (await loadRows([pageId], databaseId))[0];
  if (!row) return "";
  // Related pages the run can’t reach read as “No access”, as the app shows an unopenable one.
  const { lookup, hidden } = await agentLookup(ctx, [{ id: pageId, values: row.values }], props);
  return props
    .filter((p) => p.type !== "title")
    .map((p) => {
      const text = hidden.has(`${pageId}:${p.id}`)
        ? HIDDEN_CELL
        : propertyType(p.type).toText(row.values[p.id] as never, p.config, {
            ...lookup,
            options: p.options,
          });
      return text ? `- ${p.name}: ${text}` : null;
    })
    .filter(Boolean)
    .join("\n");
}

export const readPageTool: AgentTool = {
  name: "read_page",
  description:
    "Reads a page as markdown: its title, where it lives, its properties if it is a database row, and its body. Long pages come in parts: pass `offset` from `next_offset` to read on. Set `block_ids` when you are about to edit or suggest edits, so each top-level block starts with its id tag ⟦b:ID⟧. For a database, this returns its properties and first rows; use query_database to filter.",
  parameters: {
    type: "object",
    properties: {
      page_id: { type: "string", description: "The page's id (26 characters)." },
      offset: { type: "integer", minimum: 0 },
      block_ids: { type: "boolean" },
    },
    required: ["page_id"],
    additionalProperties: false,
  },
  kind: "read",
  label: () => "Reading a page",
  async run(args, ctx) {
    const { page } = await requirePageAccess(ctx, args.page_id, "view", { allowArchived: true });
    if (page.kind === "database") return databaseOverview(page.id, page.title, ctx, 15);
    if (page.kind === "base") {
      const n = cite(ctx, { id: page.id, title: page.title, icon: iconText(page.icon) });
      return {
        content: `# ${page.title} (base)\nid: ${page.id} · cite as [${n}]${page.archived ? " · in Trash" : ""}\n\nThis is a base: large typed tables, not a document, so it has no body to read. Use read_base to see its tables and fields, summarise_base to count and total, query_base to read records, and get_base_record for one record in full.`,
        detail: page.title,
      };
    }
    const n = cite(ctx, { id: page.id, title: page.title, icon: iconText(page.icon) });
    const [paths, blocks, props] = await Promise.all([
      breadcrumbPaths(ctx.actor.user, ctx.workspaceId, [page.id]),
      pageBlocks(page.id, ctx.actor.user, ctx.workspaceId, (id) => canReachPage(ctx, id)),
      page.databaseId ? rowProperties(page.id, page.databaseId, ctx) : Promise.resolve(""),
    ]);
    const path = (paths.get(page.id) ?? []).map((s) => s.title).join(" / ");
    // A synced block shows its source's words, so the source counts as read (see `memoryGuard`).
    for (const ref of collectSyncedRefs(blocks as Block[])) ctx.readPageIds?.add(ref.pageId);
    const body = blocksForModel(blocks as Block[], args.block_ids === true);
    const offset = int(args.offset, 0, 0, 10_000_000);
    const part = window(body, offset);
    const head = [
      `# ${page.title}`,
      `id: ${page.id} · cite as [${n}]${path ? ` · in ${path}` : ""}${page.archived ? " · in Trash" : ""}${page.locked ? " · locked" : ""}`,
      props ? `Properties:\n${props}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    const tail =
      part.nextOffset !== null
        ? `\n\n[Showing characters ${offset}–${part.nextOffset} of ${body.length}. Call read_page with offset ${part.nextOffset} for more.]`
        : "";
    return {
      content: `${offset === 0 ? `${head}\n\n` : ""}${part.text || (offset === 0 ? "(This page is empty.)" : "")}${tail}`,
      detail: page.title,
    };
  },
};

// ---------------------------------------------------------------------------------------------

export const listPagesTool: AgentTool = {
  name: "list_pages",
  description:
    "Lists the sub-pages of a page (or the rows of a database). Without a page_id, lists the pages this person opened most recently.",
  parameters: {
    type: "object",
    properties: { page_id: { type: "string" } },
    additionalProperties: false,
  },
  kind: "read",
  label: (args) => (args.page_id ? "Listing pages" : "Looking at recent pages"),
  async run(args, ctx) {
    let rows: { id: string; title: string | null; kind: string; icon_json?: unknown }[];
    let parentTitle: string | null = null;
    if (args.page_id) {
      const { page } = await requirePageAccess(ctx, args.page_id, "view");
      parentTitle = page.title;
      rows = page.kind === "database" ? [] : await pageChildren(page.id);
      if (page.kind === "database")
        rows = await all(
          "SELECT id, title, kind, icon_json FROM pages WHERE parent_type = 'database' AND parent_id = ? AND archived = 0 ORDER BY sort_index LIMIT 60",
          [page.id],
        );
    } else {
      rows = (await recentPages(ctx.actor.user.id, 20, ctx.workspaceId)) as typeof rows;
    }
    const visible = await filterVisiblePageIds(
      ctx.actor.user,
      rows.map((r) => r.id),
    );
    const out: { id: string; title: string; kind: string }[] = [];
    for (const row of rows) {
      if (!visible.has(row.id) || out.length >= 60) continue;
      const ref = await loadPageRef(row.id);
      if (!ref || ref.archived) continue;
      if (
        ref.teamspaceId &&
        ctx.ai.settings.permissions.excludedTeamspaceIds.includes(ref.teamspaceId)
      )
        continue;
      if (!(await inScope(ctx, ref))) continue;
      out.push({ id: row.id, title: row.title || "Untitled", kind: row.kind });
      // Their titles are now in front of the model (see `memoryGuard`).
      ctx.readPageIds?.add(row.id);
    }
    return {
      content: out.length
        ? JSON.stringify(out)
        : parentTitle
          ? `“${parentTitle}” has no sub-pages.`
          : "No recent pages.",
      detail: plural(out.length, "page"),
    };
  },
};

// ---------------------------------------------------------------------------------------------

const MAX_ROWS = 50;

function schemaText(props: PropertyDTO[]): string {
  return props
    .map((p) => {
      const options = p.options?.length
        ? ` (options: ${p.options
            .slice(0, 30)
            .map((o) => o.name)
            .join(", ")})`
        : "";
      return `- ${p.name}: ${p.type}${options}`;
    })
    .join("\n");
}

async function rowsText(rows: RowDTO[], props: PropertyDTO[], ctx: ToolContext): Promise<string> {
  const { lookup, hidden } = await agentLookup(ctx, rows, props);
  const shown = props.filter((p) => !["button"].includes(p.type)).slice(0, 12);
  const cell = (row: RowDTO, p: PropertyDTO) => {
    const text =
      p.type === "title"
        ? row.title || "Untitled"
        : hidden.has(`${row.id}:${p.id}`)
          ? HIDDEN_CELL
          : propertyType(p.type).toText(row.values[p.id] as never, p.config, {
              ...lookup,
              options: p.options,
            });
    return (text ?? "").replace(/\s+/g, " ").replace(/\|/g, "\\|").slice(0, 120);
  };
  const header = ["id", ...shown.map((p) => p.name)];
  return [
    `| ${header.join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${[row.id, ...shown.map((p) => cell(row, p))].join(" | ")} |`),
  ].join("\n");
}

async function databaseOverview(
  databaseId: string,
  title: string,
  ctx: ToolContext,
  limit: number,
) {
  const n = cite(ctx, { id: databaseId, title });
  const props = await loadProperties(databaseId);
  const result = await queryRows({
    databaseId,
    limit,
    includeAggregations: false,
    userId: ctx.actor.user.id,
    viewer: ctx.actor.user,
  });
  return {
    content: [
      `# ${title} (database)`,
      `id: ${databaseId} · cite as [${n}] · ${plural(result.total, "row")}`,
      `Properties:\n${schemaText(props)}`,
      result.rows.length ? `Rows:\n${await rowsText(result.rows, props, ctx)}` : "No rows yet.",
      result.total > result.rows.length
        ? `[First ${result.rows.length} of ${result.total}. Use query_database to filter, sort or see more.]`
        : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
    detail: title,
  };
}

const findProp = (props: PropertyDTO[], name: unknown): PropertyDTO | undefined => {
  const key = str(name, 200).toLowerCase();
  return props.find((p) => p.name.toLowerCase() === key || p.id === name);
};

export const queryDatabaseTool: AgentTool = {
  name: "query_database",
  description:
    "Reads rows of a database, optionally filtered and sorted. Filters name a property and an operator: is, is_not, contains, does_not_contain, starts_with, is_empty, is_not_empty, equals, greater_than, less_than, is_before, is_after. Select and status values are matched by option name. Dates are YYYY-MM-DD.",
  parameters: {
    type: "object",
    properties: {
      database_id: { type: "string" },
      filters: {
        type: "array",
        items: {
          type: "object",
          properties: {
            property: { type: "string" },
            operator: { type: "string" },
            value: {},
          },
          required: ["property", "operator"],
        },
      },
      match: { type: "string", enum: ["all", "any"], description: "Default all." },
      sort: {
        type: "object",
        properties: {
          property: { type: "string" },
          direction: { type: "string", enum: ["asc", "desc"] },
        },
      },
      limit: { type: "integer", minimum: 1, maximum: MAX_ROWS },
    },
    required: ["database_id"],
    additionalProperties: false,
  },
  kind: "read",
  label: () => "Querying a database",
  async run(args, ctx) {
    const { page } = await requirePageAccess(ctx, args.database_id, "view");
    if (page.kind !== "database") throw new ToolError(`“${page.title}” is not a database.`);
    const props = await loadProperties(page.id);
    const conditions: FilterCondition[] = [];
    for (const raw of Array.isArray(args.filters) ? args.filters.slice(0, 8) : []) {
      const f = raw as { property?: unknown; operator?: unknown; value?: unknown };
      const prop = findProp(props, f.property);
      if (!prop)
        throw new ToolError(
          `No property named “${str(f.property, 80)}”. Properties: ${props.map((p) => p.name).join(", ")}.`,
        );
      const operator = str(f.operator, 40);
      const core = propertyType(prop.type);
      if (!core.filterOperators.includes(operator as never))
        throw new ToolError(
          `“${prop.name}” (${prop.type}) can be filtered with: ${core.filterOperators.join(", ")}.`,
        );
      let value = f.value;
      if (prop.options?.length && typeof value === "string") {
        const wanted = value.toLowerCase();
        const option = prop.options.find((o) => o.name.toLowerCase() === wanted);
        if (!option && !operator.includes("empty"))
          throw new ToolError(
            `“${prop.name}” has no option “${value}”. Options: ${prop.options.map((o) => o.name).join(", ")}.`,
          );
        value = option?.id ?? value;
      }
      conditions.push({ property: prop.id, operator, value });
    }
    const sorts: SortSpec[] = [];
    if (args.sort && typeof args.sort === "object") {
      const s = args.sort as { property?: unknown; direction?: unknown };
      const prop = findProp(props, s.property);
      // A sort that names nothing real must not quietly come back unsorted.
      if (!prop && str(s.property, 80))
        throw new ToolError(
          `No property named “${str(s.property, 80)}” to sort by. Properties: ${props.map((p) => p.name).join(", ")}.`,
        );
      if (prop)
        sorts.push({ property: prop.id, direction: s.direction === "desc" ? "desc" : "asc" });
    }
    const limit = int(args.limit, 25, 1, MAX_ROWS);
    const result = await queryRows({
      databaseId: page.id,
      filter: conditions.length ? { op: args.match === "any" ? "or" : "and", conditions } : null,
      sorts,
      limit,
      includeAggregations: false,
      userId: ctx.actor.user.id,
      viewer: ctx.actor.user,
    });
    const n = cite(ctx, { id: page.id, title: page.title, icon: iconText(page.icon) });
    return {
      content: [
        `${page.title}: ${plural(result.total, "matching row")} · cite as [${n}]`,
        `Properties:\n${schemaText(props)}`,
        result.rows.length ? await rowsText(result.rows, props, ctx) : "No rows match.",
        result.total > result.rows.length
          ? `[Showing ${result.rows.length} of ${result.total}.]`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      detail: plural(result.total, "row"),
    };
  },
};

// ---------------------------------------------------------------------------------------------

export const readCommentsTool: AgentTool = {
  name: "read_comments",
  defer: true,
  group: "Reading more",
  summary: "Read the comment threads on a page",
  description:
    "Reads the comment threads on a page: each thread's id, who said what, when, and whether it is resolved. Replies are indented under their thread.",
  parameters: {
    type: "object",
    properties: { page_id: { type: "string" } },
    required: ["page_id"],
    additionalProperties: false,
  },
  kind: "read",
  label: () => "Reading comments",
  async run(args, ctx) {
    const { page } = await requirePageAccess(ctx, args.page_id, "view", { allowArchived: true });
    const stored = await listComments(page.id);
    const comments = stored.slice(-60);
    if (!comments.length) return { content: `No comments on “${page.title}”.`, detail: "None" };
    const n = cite(ctx, { id: page.id, title: page.title, icon: iconText(page.icon) });
    // A thread's first comment is the one whose id is the thread's id. The app's replies carry
    // only the thread id, so `parentCommentId` cannot tell a reply from a thread.
    const lines = comments.map((c) => {
      const text = inlineToPlain(c.body).replace(/\s+/g, " ").slice(0, 400);
      const root = c.id === c.threadId;
      const flags = `${c.createdAt.slice(0, 10)}${root && c.resolved ? ", resolved" : ""}`;
      return `${root ? `- [thread ${c.threadId}] ` : "  ↳ "}${c.agent ? `${c.agent.name} (an agent, for ${c.author?.name ?? "someone"})` : (c.author?.name ?? "Someone")} (${flags}): ${text}`;
    });
    return {
      content: `Comments on “${page.title}”${n ? ` [${n}]` : ""}:\n${lines.join("\n")}${
        stored.length > comments.length
          ? `\n[Showing the latest ${comments.length} of ${stored.length} comments.]`
          : ""
      }`,
      detail: plural(comments.length, "comment"),
    };
  },
};

export const readHistoryTool: AgentTool = {
  name: "read_history",
  defer: true,
  group: "Reading more",
  summary: "List a page’s saved versions and read what changed",
  description:
    "Lists a page's saved versions (who, when). Pass version_id to read that version's content, to see what changed.",
  parameters: {
    type: "object",
    properties: { page_id: { type: "string" }, version_id: { type: "string" } },
    required: ["page_id"],
    additionalProperties: false,
  },
  kind: "read",
  label: (args) => (args.version_id ? "Reading an earlier version" : "Looking at page history"),
  async run(args, ctx) {
    const { page } = await requirePageAccess(ctx, args.page_id, "view", { allowArchived: true });
    cite(ctx, { id: page.id, title: page.title, icon: iconText(page.icon) });
    if (typeof args.version_id === "string" && args.version_id) {
      const version = await versionDetail(page.id, args.version_id).catch(() => null);
      if (!version) throw new ToolError("No version with that id on this page.");
      const text = window(blocksForModel(version.blocks as Block[], false), 0);
      return {
        content: `# ${version.title || page.title} (version of ${version.createdAt.slice(0, 16).replace("T", " ")}, by ${version.author?.name ?? "someone"})\n\n${text.text}${
          text.nextOffset !== null
            ? "\n\n[Only the first part of this version is shown. Read the current page to compare the rest.]"
            : ""
        }`,
        detail: version.createdAt.slice(0, 10),
      };
    }
    const { versions } = await listVersions(page.id, { limit: 15 });
    if (!versions.length)
      return { content: `“${page.title}” has no saved versions yet.`, detail: "No versions" };
    return {
      content: JSON.stringify(
        versions.map((v) => ({
          version_id: v.id,
          at: v.createdAt.slice(0, 16).replace("T", " "),
          by: v.author?.name ?? null,
          title: v.title || undefined,
        })),
      ),
      detail: plural(versions.length, "version"),
    };
  },
};

export const pageUrlFor = pageUrl;
