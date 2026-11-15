import { propertyType } from "@/database/properties/registry";
import { eq } from "drizzle-orm";
import type { SessionUser } from "../auth/session";
import { all, db } from "../db/client";
import { chunked } from "../db/in-list";
import { loadProperties } from "../db/queries/database";
import { loadView } from "../db/queries/database";
import { lookupContext, workspaceOfPage } from "../db/queries/lookup";
import { loadRows, queryRows } from "../db/queries/rows";
import { pageDocuments, pages } from "../db/schema";
import { filterVisiblePageIds } from "../permissions/resolve";
import { getWorkspaceById } from "../tenancy/workspaces";
import { withAgentNames } from "./agents";
import { rowsToCsv } from "./csv";
import { blocksToHtml, esc, pageToHtml } from "./html";
import { type Block, pageToMarkdown } from "./markdown";
import { resolveSyncedCopies } from "./synced";
import { withWhiteboards } from "./whiteboards";
import { ZipWriter } from "./zip";

export async function exportPageMarkdown(
  pageId: string,
  viewer: SessionUser | null,
): Promise<{ name: string; content: string }> {
  const page = await db().query.pages.findFirst({ where: eq(pages.id, pageId) });
  const doc = await db().query.pageDocuments.findFirst({
    where: eq(pageDocuments.pageId, pageId),
  });
  const properties = page?.databaseId
    ? await pagePropertyText(pageId, page.databaseId, viewer)
    : [];
  const blocks = await withAgentNames(
    await resolveSyncedCopies(
      await withWhiteboards(pageId, (doc?.snapshotJson ?? []) as Block[]),
      viewer,
      page?.workspaceId ?? null,
    ),
    page?.workspaceId ?? null,
  );
  return {
    name: `${(page?.title || "Untitled").replace(/[\\/:*?"<>|\p{Cc}]/gu, "-")}.md`,
    content: pageToMarkdown({ title: page?.title ?? "Untitled", blocks, properties }),
  };
}

export async function exportPageHtml(
  pageId: string,
  viewer: SessionUser | null = null,
): Promise<{ name: string; content: string }> {
  const page = await db().query.pages.findFirst({ where: eq(pages.id, pageId) });
  const doc = await db().query.pageDocuments.findFirst({
    where: eq(pageDocuments.pageId, pageId),
  });
  const blocks = await withAgentNames(
    await resolveSyncedCopies(
      await withWhiteboards(pageId, (doc?.snapshotJson ?? []) as Block[]),
      viewer,
      page?.workspaceId ?? null,
    ),
    page?.workspaceId ?? null,
  );
  return {
    name: `${(page?.title || "Untitled").replace(/[\\/:*?"<>|\p{Cc}]/gu, "-")}.html`,
    content: `<!doctype html><meta charset="utf-8"><title>${esc(page?.title ?? "Untitled")}</title>${pageToHtml(
      { title: page?.title ?? "Untitled", blocks },
    )}`,
  };
}

const LINKED_TYPES = new Set(["relation", "files"]);

async function pagePropertyText(pageId: string, databaseId: string, viewer: SessionUser | null) {
  const props = await loadProperties(databaseId);
  const rows = await all<{ property_id: string; value_text: string | null }>(
    "SELECT property_id, value_text FROM property_values WHERE page_id = ?",
    [pageId],
  );
  const byId = new Map(rows.map((r) => [r.property_id, r.value_text ?? ""]));
  const values = (await loadRows([pageId], databaseId))[0]?.values ?? {};
  const lookup = await lookupContext(
    new Map([[pageId, values]]),
    new Map(props.map((p) => [p.id, p])),
    viewer,
  );
  return props
    .filter((p) => p.type !== "title")
    .map((p) => ({
      name: p.name,
      value: LINKED_TYPES.has(p.type)
        ? propertyType(p.type).toText(values[p.id] as any, p.config, {
            ...lookup,
            options: p.options,
          })
        : (byId.get(p.id) ?? ""),
    }));
}

export async function exportDatabaseCsv(
  databaseId: string,
  viewId: string | null,
  viewer: SessionUser | null,
  options: { timezone?: string } = {},
): Promise<{ name: string; content: string }> {
  const props = await loadProperties(databaseId);
  const view = viewId ? await loadView(viewId) : null;
  // Date filters such as "This week" mean the same days they show in the view.
  const workspaceId = view?.filter ? await workspaceOfPage(databaseId) : null;
  const workspace = workspaceId ? await getWorkspaceById(workspaceId) : null;
  const result = await queryRows({
    databaseId,
    filter: view?.filter ?? null,
    sorts: view?.sorts ?? [],
    limit: 10000,
    includeAggregations: false,
    // "Me" filters in a saved view mean whoever exports it.
    userId: viewer?.id ?? null,
    viewer,
    timezone: options.timezone,
    weekStart: workspace?.settingsJson.startWeekOn,
  });
  const visible = view?.visibleProperties
    ? props.filter((p) => view.visibleProperties!.includes(p.id) || p.type === "title")
    : props;
  const lookup = await lookupContext(
    new Map(result.rows.map((r) => [r.id, r.values])),
    new Map(props.map((p) => [p.id, p])),
    viewer,
  );
  const page = await db().query.pages.findFirst({ where: eq(pages.id, databaseId) });
  return {
    name: `${(page?.title || "Database").replace(/[\\/:*?"<>|\p{Cc}]/gu, "-")}.csv`,
    content: rowsToCsv(result.rows, visible, lookup),
  };
}

export async function exportDatabaseMarkdown(
  databaseId: string,
  viewer: SessionUser | null,
): Promise<{ name: string; content: string }> {
  const props = await loadProperties(databaseId);
  const result = await queryRows({
    databaseId,
    limit: 10000,
    includeAggregations: false,
    viewer,
  });
  const page = await db().query.pages.findFirst({ where: eq(pages.id, databaseId) });
  const lookup = await lookupContext(
    new Map(result.rows.map((r) => [r.id, r.values])),
    new Map(props.map((p) => [p.id, p])),
    viewer,
  );
  const header = `| ${props.map((p) => p.name).join(" | ")} |`;
  const sep = `| ${props.map(() => "---").join(" | ")} |`;
  const body = result.rows.map(
    (row) =>
      `| ${props
        .map((p) =>
          propertyType(p.type)
            .toText(row.values[p.id] as any, p.config, { ...lookup, options: p.options })
            .replace(/\|/g, "\\|"),
        )
        .join(" | ")} |`,
  );
  return {
    name: `${(page?.title || "Database").replace(/[\\/:*?"<>|\p{Cc}]/gu, "-")}.md`,
    content: [`# ${page?.title ?? "Database"}`, "", header, sep, ...body].join("\n"),
  };
}

type ExportNode = { id: string; path: string };

const safeName = (title: string) => (title || "Untitled").replace(/[\\/:*?"<>|\p{Cc}]/gu, "-");

export async function exportPageZip(
  pageId: string,
  options: { withSubpages?: boolean; format?: "markdown" | "html"; viewer: SessionUser | null },
): Promise<Uint8Array> {
  const zip = new ZipWriter();
  const format = options.format ?? "markdown";
  const seen = new Set<string>();
  const root = await db().query.pages.findFirst({ where: eq(pages.id, pageId) });
  if (!root) return zip.finish();
  const workspaceId = root.workspaceId;
  let level: ExportNode[] = [{ id: pageId, path: "" }];

  while (level.length) {
    const next: ExportNode[] = [];
    for (const { id, path } of level) {
      if (seen.has(id)) continue;
      seen.add(id);
      const page =
        id === pageId ? root : await db().query.pages.findFirst({ where: eq(pages.id, id) });
      if (!page) continue;

      if (page.kind === "database") {
        const csv = await exportDatabaseCsv(id, null, options.viewer);
        zip.add(`${path}${csv.name}`, csv.content);
      }
      const file =
        format === "html"
          ? await exportPageHtml(id, options.viewer)
          : await exportPageMarkdown(id, options.viewer);
      zip.add(`${path}${file.name}`, file.content);

      if (options.withSubpages !== false) {
        const folder = `${path}${safeName(page.title)}/`;
        for (const child of await visibleChildren(id, workspaceId, options.viewer))
          next.push({ id: child, path: folder });
      }
    }
    level = next;
  }
  return zip.finish();
}

async function visibleChildren(
  parentId: string,
  workspaceId: string | null,
  viewer: SessionUser | null,
): Promise<string[]> {
  if (!workspaceId) return [];
  const children = await all<{ id: string }>(
    `SELECT id FROM pages WHERE parent_id = ? AND parent_type IN ('page','database')
       AND archived = 0 AND workspace_id = ?`,
    [parentId, workspaceId],
  );
  const visible = await filterVisiblePageIds(
    viewer,
    children.map((c) => c.id),
  );
  return children.map((c) => c.id).filter((id) => visible.has(id));
}

export async function exportWorkspaceZip(
  workspaceId: string,
  viewer: SessionUser | null,
): Promise<Uint8Array> {
  const roots = await all<{ id: string }>(
    `SELECT id FROM pages WHERE workspace_id = ? AND archived = 0
       AND parent_type IN ('teamspace','workspace_private')`,
    [workspaceId],
  );
  const visible = new Set<string>();
  for (const slice of chunked(
    roots.map((r) => r.id),
    90,
  ))
    for (const id of await filterVisiblePageIds(viewer, slice)) visible.add(id);
  const zip = new ZipWriter();
  for (const root of roots) {
    if (!visible.has(root.id)) continue;
    const bytes = await exportPageZip(root.id, { withSubpages: true, viewer });
    zip.add(`${root.id}.zip`, bytes);
  }
  return zip.finish();
}

export * from "./markdown";
export * from "./html";
export * from "./csv";
export * from "./zip";
export * from "./synced";
export * from "./whiteboards";
export { blocksToHtml };
