import { propertyType } from "@/database/properties/registry";
import { eq } from "drizzle-orm";
import type { SessionUser } from "../auth/session";
import { all, db } from "../db/client";
import { loadProperties } from "../db/queries/database";
import { loadView } from "../db/queries/database";
import { lookupContext } from "../db/queries/lookup";
import { loadRows, queryRows } from "../db/queries/rows";
import { pageDocuments, pages } from "../db/schema";
import { rowsToCsv } from "./csv";
import { blocksToHtml, pageToHtml } from "./html";
import { type Block, pageToMarkdown } from "./markdown";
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
  return {
    name: `${(page?.title || "Untitled").replace(/[\\/:*?"<>|]/g, "-")}.md`,
    content: pageToMarkdown({
      title: page?.title ?? "Untitled",
      blocks: (doc?.snapshotJson ?? []) as Block[],
      properties,
    }),
  };
}

export async function exportPageHtml(pageId: string): Promise<{ name: string; content: string }> {
  const page = await db().query.pages.findFirst({ where: eq(pages.id, pageId) });
  const doc = await db().query.pageDocuments.findFirst({
    where: eq(pageDocuments.pageId, pageId),
  });
  return {
    name: `${(page?.title || "Untitled").replace(/[\\/:*?"<>|]/g, "-")}.html`,
    content: `<!doctype html><meta charset="utf-8"><title>${page?.title ?? "Untitled"}</title>${pageToHtml(
      { title: page?.title ?? "Untitled", blocks: (doc?.snapshotJson ?? []) as Block[] },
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
): Promise<{ name: string; content: string }> {
  const props = await loadProperties(databaseId);
  const view = viewId ? await loadView(viewId) : null;
  const result = await queryRows({
    databaseId,
    filter: view?.filter ?? null,
    sorts: view?.sorts ?? [],
    limit: 10000,
    includeAggregations: false,
    viewer,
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
    name: `${(page?.title || "Database").replace(/[\\/:*?"<>|]/g, "-")}.csv`,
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
    name: `${(page?.title || "Database").replace(/[\\/:*?"<>|]/g, "-")}.md`,
    content: [`# ${page?.title ?? "Database"}`, "", header, sep, ...body].join("\n"),
  };
}

export async function exportPageZip(
  pageId: string,
  options: { withSubpages?: boolean; format?: "markdown" | "html"; viewer: SessionUser | null },
): Promise<Uint8Array> {
  const zip = new ZipWriter();
  const format = options.format ?? "markdown";
  const seen = new Set<string>();
  const queue = [{ id: pageId, path: "" }];

  while (queue.length) {
    const { id, path } = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const page = await db().query.pages.findFirst({ where: eq(pages.id, id) });
    if (!page) continue;

    if (page.kind === "database") {
      const csv = await exportDatabaseCsv(id, null, options.viewer);
      zip.add(`${path}${csv.name}`, csv.content);
    }
    const file =
      format === "html" ? await exportPageHtml(id) : await exportPageMarkdown(id, options.viewer);
    zip.add(`${path}${file.name}`, file.content);

    if (options.withSubpages !== false) {
      const children = await all<{ id: string; title: string }>(
        "SELECT id, title FROM pages WHERE parent_id = ? AND parent_type IN ('page','database') AND archived = 0",
        [id],
      );
      const folder = `${path}${(page.title || "Untitled").replace(/[\\/:*?"<>|]/g, "-")}/`;
      for (const child of children) queue.push({ id: child.id, path: folder });
    }
  }
  return zip.finish();
}

export async function exportWorkspaceZip(viewer: SessionUser | null): Promise<Uint8Array> {
  const roots = await all<{ id: string }>(
    "SELECT id FROM pages WHERE archived = 0 AND parent_type IN ('teamspace','workspace_private')",
  );
  const zip = new ZipWriter();
  for (const root of roots) {
    const bytes = await exportPageZip(root.id, { withSubpages: true, viewer });
    zip.add(`${root.id}.zip`, bytes);
  }
  return zip.finish();
}

export * from "./markdown";
export * from "./html";
export * from "./csv";
export * from "./zip";
export { blocksToHtml };
