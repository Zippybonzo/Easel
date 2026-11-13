import { propertyType } from "@/database/properties/registry";
import type { PropertyTypeId } from "@/database/properties/registry.types";
import { forbidden } from "@/lib/errors";
import type { SessionUser } from "../auth/session";
import { loadProperties } from "../db/queries/database";
import { archivePage, requireNotTrashed, requirePage } from "../db/queries/pages";
import { createDatabase, createProperty, updateProperty } from "../db/queries/properties";
import { BULK_CELL_LIMIT, bulkWeight, bulkWriteRows } from "../db/queries/row-bulk";
import { inferPropertyType } from "../export/csv";
import { requireParentPermission } from "../permissions/targets";

/** A simple table or a run of lines from a page, as the editor's "Turn into database" sends it. */
export type TableDraft = {
  title: string;
  columns: { name: string; type?: "checkbox" }[];
  rows: string[][];
};

const SELECT_TYPES = new Set(["select", "multi_select"]);

function optionsFor(type: string, values: string[]) {
  if (!SELECT_TYPES.has(type)) return undefined;
  const names = values.flatMap((value) =>
    type === "multi_select" ? value.split(",").map((part) => part.trim()) : [value.trim()],
  );
  return [...new Set(names.filter(Boolean))].slice(0, 100).map((name) => ({ name }));
}

/**
 * Makes an inline database inside the page from a table's columns and rows. Each column after
 * the first gets the type its values fit (numbers, dates, checkboxes, a handful of repeated
 * words as a select), as importing a CSV does; the first column holds the row names.
 * The same check as adding a database from the editor's / menu: edit access to the page.
 */
export async function databaseFromTable(
  user: SessionUser,
  pageId: string,
  draft: TableDraft,
): Promise<{ databaseId: string; viewId: string }> {
  const { workspaceId } = await requireParentPermission(user, "page", pageId, "edit");
  await requireNotTrashed(pageId);
  if ((await requirePage(pageId)).locked) throw forbidden("This page is locked");

  const created = await createDatabase({
    parentType: "page",
    parentId: pageId,
    title: draft.title.trim() || "Untitled",
    actorId: user.id,
    workspaceId,
    isInline: true,
    layout: "table",
    withDefaultProperties: false,
  });
  const { databaseId } = created;
  try {
    await fillDatabase(user, databaseId, draft);
  } catch (error) {
    // A database with half its columns or rows is worse than none: the editor keeps the blocks.
    await archivePage(databaseId, user.id, true, { quiet: true }).catch(() => {});
    throw error;
  }
  return created;
}

async function fillDatabase(user: SessionUser, databaseId: string, draft: TableDraft) {
  const titleProp = (await loadProperties(databaseId)).find((p) => p.type === "title");
  if (!titleProp) return;
  const firstName = draft.columns[0]?.name.trim();
  if (firstName && firstName !== titleProp.name)
    await updateProperty(titleProp.id, { name: firstName.slice(0, 120) }, user.id);

  const columnIds: string[] = [titleProp.id];
  for (let index = 1; index < draft.columns.length; index++) {
    const column = draft.columns[index]!;
    const values = draft.rows.map((row) => row[index] ?? "");
    const type = (column.type ?? inferPropertyType(values)) as PropertyTypeId;
    const property = await createProperty({
      databaseId,
      name: column.name.trim().slice(0, 120) || `Column ${index + 1}`,
      type,
      actorId: user.id,
      options: optionsFor(type, values),
    });
    columnIds.push(property.id);
  }

  const properties = new Map((await loadProperties(databaseId)).map((p) => [p.id, p]));
  const creates = draft.rows.map((row) => {
    const values: Record<string, unknown> = {};
    columnIds.forEach((propertyId, index) => {
      const property = properties.get(propertyId);
      const raw = row[index] ?? "";
      if (!property || !raw.trim()) return;
      const parsed = propertyType(property.type).parse(raw, property.config, {
        options: property.options,
      });
      if (parsed !== undefined && parsed !== null) values[propertyId] = parsed;
    });
    return values;
  });

  // Rows go in as few writes as the bulk limit allows, in their order on the page.
  let batch: Record<string, unknown>[] = [];
  for (const values of creates) {
    if (batch.length && bulkWeight([], [...batch, values]) > BULK_CELL_LIMIT) {
      await bulkWriteRows({ databaseId, cells: [], creates: batch, actorId: user.id });
      batch = [];
    }
    batch.push(values);
  }
  if (batch.length)
    await bulkWriteRows({ databaseId, cells: [], creates: batch, actorId: user.id });
}
