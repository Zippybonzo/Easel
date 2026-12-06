import { propertyType } from "@/database/properties/registry";
import type { PropertyTypeId } from "@/database/properties/registry.types";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, eq } from "drizzle-orm";
import { all, db, first, raw } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { recordActivity } from "../db/queries/activity";
import { defaultOptionsFor } from "../db/queries/views";
import { databases, pages, properties, views } from "../db/schema";
import type { WorkspaceRole } from "../db/schema";
import { atLeast } from "../permissions/types";
import type { PermissionLevel } from "../permissions/types";

export const WIKI_ROW_BATCH = 85;

export type WikiConversion = { databaseId: string; converted: number; alreadyWiki: boolean };

export function canConvertToWiki(level: PermissionLevel, role: WorkspaceRole): boolean {
  return atLeast(level, "full") && role !== "guest";
}

export function assertCanConvertToWiki(level: PermissionLevel, role: WorkspaceRole): void {
  if (!canConvertToWiki(level, role))
    throw forbidden("Only members with full access can turn a page into a wiki");
}

export async function isWiki(pageId: string, workspaceId: string): Promise<boolean> {
  const row = await first<{ wiki: number | null }>(
    "SELECT json_extract(page_settings_json, '$.wiki') AS wiki FROM pages WHERE id = ? AND workspace_id = ?",
    [pageId, workspaceId],
  );
  return row?.wiki === 1;
}

type WikiPage = {
  id: string;
  kind: string;
  archived: number;
  database_id: string | null;
  settings: string | null;
};

const WIKI_PROPERTIES: {
  name: string;
  type: PropertyTypeId;
  config?: Record<string, unknown>;
}[] = [
  { name: "Owner", type: "person", config: { limit: "single", notifyOnAssign: false } },
  { name: "Verification", type: "verification" },
  { name: "Tags", type: "multi_select" },
  { name: "Last edited time", type: "last_edited_time" },
];

async function createWikiSchema(page: WikiPage, actorId: string): Promise<void> {
  const now = nowIso();
  const titleId = newId();
  const ids = WIKI_PROPERTIES.map(() => newId());
  const [owner, verification, , lastEdited] = ids;
  const allIds = [titleId, ...ids];
  const settings = { ...(page.settings ? JSON.parse(page.settings) : {}), wiki: true };

  const stmts: any[] = [
    db().insert(properties).values({
      id: titleId,
      databaseId: page.id,
      name: "Name",
      type: "title",
      configJson: {},
      sortIndex: 1024,
      hiddenByDefault: 0,
      createdAt: now,
      updatedAt: now,
    }),
    ...WIKI_PROPERTIES.map((p, i) =>
      db()
        .insert(properties)
        .values({
          id: ids[i]!,
          databaseId: page.id,
          name: p.name,
          type: p.type,
          configJson: { ...propertyType(p.type).defaultConfig(), ...(p.config ?? {}) },
          sortIndex: (i + 2) * 1024,
          hiddenByDefault: 0,
          createdAt: now,
          updatedAt: now,
        }),
    ),
    db().insert(databases).values({
      pageId: page.id,
      isInline: 0,
      descriptionJson: null,
      titlePropertyId: titleId,
      nextId: 1,
      depGraphJson: {},
      timeDependent: 0,
      createdAt: now,
      updatedAt: now,
    }),
    db()
      .insert(views)
      .values({
        id: newId(),
        databaseId: page.id,
        name: "All pages",
        layout: "table",
        sortIndex: 1024,
        filterJson: null,
        sortsJson: [],
        groupJson: null,
        subGroupJson: null,
        visiblePropertiesJson: allIds,
        optionsJson: defaultOptionsFor("table"),
        isDefault: 1,
        createdBy: actorId,
        locked: 0,
        createdAt: now,
        updatedAt: now,
      }),
    db()
      .insert(views)
      .values({
        id: newId(),
        databaseId: page.id,
        name: "Home",
        layout: "list",
        sortIndex: 2048,
        filterJson: null,
        sortsJson: [{ property: lastEdited!, direction: "desc" }],
        groupJson: null,
        subGroupJson: null,
        visiblePropertiesJson: [titleId, verification!, owner!],
        optionsJson: defaultOptionsFor("list"),
        isDefault: 0,
        createdBy: actorId,
        locked: 0,
        createdAt: now,
        updatedAt: now,
      }),
    db()
      .update(pages)
      .set({ kind: "database", pageSettingsJson: settings, updatedAt: now })
      .where(and(eq(pages.id, page.id), eq(pages.kind, "page"))),
  ];
  await db().batch(stmts as [any, ...any[]]);
}

export async function convertToWiki(input: {
  pageId: string;
  workspaceId: string;
  actorId: string;
}): Promise<WikiConversion> {
  const page = await first<WikiPage>(
    "SELECT id, kind, archived, database_id, page_settings_json AS settings FROM pages WHERE id = ? AND workspace_id = ?",
    [input.pageId, input.workspaceId],
  );
  if (!page) throw notFound("Page not found");
  const wiki = page.settings ? JSON.parse(page.settings).wiki === true : false;

  if (!wiki) {
    if (page.archived) throw badRequest("Pages in the trash cannot be turned into a wiki");
    if (page.kind !== "page") throw badRequest("Only pages can be turned into a wiki");
    if (page.database_id) throw badRequest("A page inside a database cannot become a wiki");
    await createWikiSchema(page, input.actorId);
  }

  const children = await all<{ id: string }>(
    "SELECT id FROM pages WHERE workspace_id = ? AND parent_type = 'page' AND parent_id = ? AND kind = 'page' ORDER BY sort_index, id",
    [input.workspaceId, input.pageId],
  );
  const now = nowIso();
  for (const slice of chunked(
    children.map((c) => c.id),
    WIKI_ROW_BATCH,
  )) {
    await raw().batch([
      raw()
        .prepare(
          `UPDATE pages SET parent_type = 'database', database_id = ?, updated_at = ?
           WHERE workspace_id = ? AND parent_type = 'page' AND parent_id = ? AND kind = 'page'
             AND id IN (${placeholders(slice)})`,
        )
        .bind(input.pageId, now, input.workspaceId, input.pageId, ...slice),
    ]);
  }

  if (!wiki)
    await recordActivity({
      actorId: input.actorId,
      workspaceId: input.workspaceId,
      pageId: input.pageId,
      databaseId: input.pageId,
      kind: "database.schema_changed",
      payload: { wiki: true, rows: children.length },
    });
  return { databaseId: input.pageId, converted: children.length, alreadyWiki: wiki };
}
