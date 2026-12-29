import { propertyType } from "@/database/properties/registry";
import type { PropertyDTO, SelectOptionDTO } from "@/database/types";
import { badRequest, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { inlineToPlain } from "@/lib/rich-text";
import { between } from "@/lib/sort-index";
import { nowIso } from "@/lib/time";
import { eq, sql } from "drizzle-orm";
import {
  changedRecord,
  fullRecord,
  publishResync,
  publishRowsLazily,
  publishSchemaChanged,
} from "../../collab/database";
import { MAX_DELTA_ROWS } from "../../collab/publish";
import { type RowAssignments, queueAssignments, rowAssignments } from "../../notifications/people";
import { enqueue, enqueueMany } from "../../queue/producer";
import { all, db, first } from "../client";
import { chunked, placeholders } from "../in-list";
import {
  activity,
  databases,
  pageDocuments,
  pages,
  propertyHistory,
  propertyValues,
  selectOptions,
} from "../schema";
import { propertyMap } from "./database";
import { lookupContext } from "./lookup";
import { assertPageCapacity } from "./pages";
import { type RecomputeJob, dependentsOf, recomputeNow } from "./recompute";
import { loadRowsWithProps } from "./rows";
import { setPropertyValues } from "./values";

export const BULK_CELL_LIMIT = 500;

export type BulkCell = { pageId: string; propertyId: string; value: unknown };

const NEW_OPTION = /^new:(.*)$/s;
const OPTION_COLORS = [
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
];
const DEFERRED_TYPES = new Set(["relation", "files"]);
const VALUE_ROWS_PER_STATEMENT = 11;
const HISTORY_ROWS_PER_STATEMENT = 12;
const DOCUMENT_ROWS_PER_STATEMENT = 17;

export const bulkWeight = (cells: unknown[], creates: Record<string, unknown>[]) =>
  cells.length + creates.reduce((n, values) => n + Math.max(1, Object.keys(values).length), 0);

type Patch = Record<string, unknown>;

export async function bulkWriteRows(input: {
  databaseId: string;
  cells: BulkCell[];
  creates: Patch[];
  actorId: string;
}): Promise<{ updated: string[]; created: string[] }> {
  const { databaseId, actorId } = input;
  const props = await propertyMap(databaseId);
  const writable = (propertyId: string) => {
    const prop = props.get(propertyId);
    if (!prop) throw badRequest("Some of these properties are not part of this database");
    return !propertyType(prop.type).isComputed;
  };

  const patches = new Map<string, Patch>();
  for (const cell of input.cells) {
    if (!writable(cell.propertyId)) continue;
    const patch = patches.get(cell.pageId) ?? {};
    patch[cell.propertyId] = cell.value;
    patches.set(cell.pageId, patch);
  }
  const updated = [...patches.keys()];

  const now = nowIso();
  const stmts: any[] = [];
  const created: string[] = [];

  if (input.creates.length) {
    const database = await first<{ workspace_id: string | null; teamspace_id: string | null }>(
      "SELECT p.workspace_id, p.teamspace_id FROM pages p JOIN databases d ON d.page_id = p.id WHERE p.id = ?",
      [databaseId],
    );
    if (!database) throw notFound("This database does not exist");
    if (!database.workspace_id) throw badRequest("The database does not belong to a workspace");
    await assertPageCapacity(database.workspace_id, input.creates.length);
    const last = await first<{ mx: number | null }>(
      "SELECT MAX(sort_index) AS mx FROM pages WHERE database_id = ? AND archived = 0",
      [databaseId],
    );
    const uniqueProps = [...props.values()].filter((p) => p.type === "unique_id");
    const firstNumber = new Map<string, number>();
    if (uniqueProps.length) {
      const rows = await all<{ next_id: number }>(
        "UPDATE databases SET next_id = next_id + ? WHERE page_id = ? RETURNING next_id",
        [input.creates.length, databaseId],
      );
      const start = Math.round(rows[0]?.next_id ?? input.creates.length + 1) - input.creates.length;
      for (const p of uniqueProps) firstNumber.set(p.id, start);
    }

    let sortIndex = last?.mx ?? null;
    const documents: (typeof pageDocuments.$inferInsert)[] = [];
    input.creates.forEach((values, i) => {
      const id = newId();
      sortIndex = between(sortIndex, null);
      const patch: Patch = {};
      for (const [propertyId, value] of Object.entries(values))
        if (writable(propertyId)) patch[propertyId] = value;
      for (const prop of props.values()) {
        if (prop.id in patch) continue;
        if (prop.type === "status" && prop.config?.defaultOptionId)
          patch[prop.id] = prop.config.defaultOptionId;
        if (prop.type === "unique_id")
          patch[prop.id] = {
            prefix: prop.config?.prefix ?? "",
            number: (firstNumber.get(prop.id) ?? 0) + i,
          };
      }
      const titleProp = [...props.values()].find((p) => p.type === "title");
      const title = titleProp && patch[titleProp.id] ? inlineToPlain(patch[titleProp.id]) : "";
      stmts.push(
        db().insert(pages).values({
          id,
          kind: "page",
          parentType: "database",
          parentId: databaseId,
          databaseId,
          teamspaceId: database.teamspace_id,
          workspaceId: database.workspace_id,
          title,
          sortIndex,
          createdBy: actorId,
          lastEditedBy: actorId,
          lastEditedAt: now,
          archived: 0,
          propertiesCacheJson: {},
          createdAt: now,
          updatedAt: now,
        }),
        db()
          .insert(activity)
          .values({
            id: newId(),
            actorId,
            pageId: id,
            databaseId,
            teamspaceId: database.teamspace_id,
            kind: "page.created",
            payloadJson: { title, bulk: true },
            workspaceId: database.workspace_id,
            createdAt: now,
          }),
      );
      documents.push({
        pageId: id,
        snapshotJson: [],
        plainText: "",
        snapshotVersion: "0",
        updatedAt: now,
      });
      patches.set(id, patch);
      created.push(id);
    });
    for (const slice of chunked(documents, DOCUMENT_ROWS_PER_STATEMENT))
      stmts.push(db().insert(pageDocuments).values(slice));
  }

  const allIds = [...patches.keys()];
  const createdSet = new Set(created);
  const existingIds = allIds.filter((id) => !createdSet.has(id));
  const stored = new Map<string, Map<string, { json: unknown; text: string | null }>>();
  const previousCache = new Map<string, Record<string, unknown>>();
  for (const slice of chunked(existingIds, 89)) {
    const values = await all<{
      page_id: string;
      property_id: string;
      value_json: string | null;
      value_text: string | null;
    }>(
      `SELECT page_id, property_id, value_json, value_text FROM property_values WHERE page_id IN (${placeholders(slice)})`,
      slice,
    );
    for (const v of values) {
      const bucket = stored.get(v.page_id) ?? new Map();
      bucket.set(v.property_id, {
        json: v.value_json ? JSON.parse(v.value_json) : null,
        text: v.value_text,
      });
      stored.set(v.page_id, bucket);
    }
    const caches = await all<{ id: string; properties_cache_json: string | null }>(
      `SELECT id, properties_cache_json FROM pages WHERE id IN (${placeholders(slice)})`,
      slice,
    );
    for (const c of caches)
      previousCache.set(c.id, c.properties_cache_json ? JSON.parse(c.properties_cache_json) : {});
  }

  const createdOptions = new Map<string, SelectOptionDTO[]>();
  const resolveOption = (prop: PropertyDTO, raw: string): string => {
    const match = NEW_OPTION.exec(raw);
    if (!match) return raw;
    const name = match[1]!.trim();
    if (!name) return "";
    const existing = prop.options?.find((o) => o.name.toLowerCase() === name.toLowerCase());
    if (existing) return existing.id;
    const made = createdOptions.get(prop.id) ?? [];
    const again = made.find((o) => o.name.toLowerCase() === name.toLowerCase());
    if (again) return again.id;
    const known = [...(prop.options ?? []), ...made];
    const option: SelectOptionDTO = {
      id: newId(),
      name,
      color: OPTION_COLORS[known.length % OPTION_COLORS.length]!,
      sortIndex: Math.max(0, ...known.map((o) => o.sortIndex)) + 1,
      group: prop.type === "status" ? "todo" : null,
    };
    made.push(option);
    createdOptions.set(prop.id, made);
    stmts.push(
      db()
        .insert(selectOptions)
        .values({ ...option, propertyId: prop.id, createdAt: now, updatedAt: now }),
    );
    return option.id;
  };

  const applied = new Map<string, Patch>();
  const deferred = new Map<string, Patch>();
  for (const [pageId, patch] of patches) {
    const out: Patch = {};
    for (const [propertyId, raw] of Object.entries(patch)) {
      // A stale tab can still write to a property that was deleted since it loaded.
      const prop = props.get(propertyId);
      if (!prop) continue;
      if (DEFERRED_TYPES.has(prop.type)) {
        deferred.set(pageId, { ...(deferred.get(pageId) ?? {}), [propertyId]: raw });
        continue;
      }
      let value = raw;
      if (prop.type === "select" || prop.type === "status")
        value = typeof raw === "string" ? resolveOption(prop, raw) || null : raw;
      if (prop.type === "multi_select" && Array.isArray(raw))
        value = [
          ...new Set(
            raw
              .map((v) => (typeof v === "string" ? resolveOption(prop, v) : String(v)))
              .filter(Boolean),
          ),
        ];
      const checked = propertyType(prop.type).validate(value, prop.config);
      if (!checked.ok) throw badRequest(`${prop.name}: ${checked.error}`);
      out[propertyId] = checked.value;
    }
    applied.set(pageId, out);
  }

  const lookup = await lookupContext(applied, props);
  const valueRows: (typeof propertyValues.$inferInsert)[] = [];
  const historyRows: (typeof propertyHistory.$inferInsert)[] = [];
  const touchedProps = new Set<string>();
  const assignments: RowAssignments[] = [];

  for (const [pageId, patch] of applied) {
    const previous = stored.get(pageId);
    // Pasting or filling down people notifies the newly assigned, once per person for all rows.
    if (previousCache.get(pageId)?.__is_template !== true) {
      const before: Record<string, unknown> = {};
      for (const propertyId of Object.keys(patch))
        if (props.get(propertyId)?.type === "person")
          before[propertyId] = previous?.get(propertyId)?.json ?? null;
      const assigned = rowAssignments(pageId, props, before, patch, actorId);
      if (assigned) assignments.push(assigned);
    }
    const cache: Record<string, unknown> = {
      __is_template: previousCache.get(pageId)?.__is_template === true,
    };
    for (const [propertyId, v] of previous ?? [])
      if (props.has(propertyId)) cache[propertyId] = v.text ?? v.json;
    let title: string | undefined;

    for (const [propertyId, value] of Object.entries(patch)) {
      const prop = props.get(propertyId);
      if (!prop) continue;
      const core = propertyType(prop.type);
      const options = [...(prop.options ?? []), ...(createdOptions.get(prop.id) ?? [])];
      const s = core.serialise(value as any, prop.config, { ...lookup, options });
      valueRows.push({
        pageId,
        propertyId,
        valueJson: s.json,
        valueText: s.text,
        valueNumber: s.number,
        valueDate: s.date,
        valueDateEnd: s.dateEnd,
        updatedAt: now,
      });
      touchedProps.add(propertyId);
      const old = previous?.get(propertyId)?.json ?? null;
      if (!createdSet.has(pageId) && JSON.stringify(old) !== JSON.stringify(s.json))
        historyRows.push({
          id: newId(),
          pageId,
          propertyId,
          oldValueJson: old,
          newValueJson: s.json,
          actorId,
          createdAt: now,
        });
      if (prop.type === "title") title = inlineToPlain(value);
      cache[propertyId] = core.toText(value as any, prop.config, { options });
    }

    stmts.push(
      db()
        .update(pages)
        .set({
          propertiesCacheJson: cache,
          lastEditedBy: actorId,
          lastEditedAt: now,
          updatedAt: now,
          ...(title !== undefined ? { title } : {}),
        })
        .where(eq(pages.id, pageId)),
    );
  }

  for (const slice of chunked(valueRows, VALUE_ROWS_PER_STATEMENT))
    stmts.push(
      db()
        .insert(propertyValues)
        .values(slice)
        .onConflictDoUpdate({
          target: [propertyValues.pageId, propertyValues.propertyId],
          set: {
            valueJson: sql`excluded.value_json`,
            valueText: sql`excluded.value_text`,
            valueNumber: sql`excluded.value_number`,
            valueDate: sql`excluded.value_date`,
            valueDateEnd: sql`excluded.value_date_end`,
            updatedAt: sql`excluded.updated_at`,
          },
        }),
    );
  for (const slice of chunked(historyRows, HISTORY_ROWS_PER_STATEMENT))
    stmts.push(db().insert(propertyHistory).values(slice));

  if (stmts.length) await db().batch(stmts as [any, ...any[]]);

  const synced: RecomputeJob[] = [];
  for (const [pageId, patch] of deferred) {
    const result = await setPropertyValues(pageId, databaseId, patch, actorId, {
      skipRecompute: true,
    });
    synced.push(...result.synced);
    for (const propertyId of Object.keys(patch)) touchedProps.add(propertyId);
  }

  if (assignments.length) await queueAssignments(actorId, assignments, props);

  // A formula or rollup that reads nothing these rows were given (`1 + 1`, a count of no
  // links) still has its value from the start, as on a row added by hand.
  const fresh: RecomputeJob[] = [];
  if (created.length) {
    const computed = [...props.values()].filter((p) => p.type === "formula" || p.type === "rollup");
    if (computed.length) {
      const graph = (
        await db().query.databases.findFirst({ where: eq(databases.pageId, databaseId) })
      )?.depGraphJson;
      const covered = new Set(dependentsOf(graph ?? {}, [...touchedProps]));
      if (computed.some((p) => !covered.has(p.id)))
        fresh.push({ databaseId, pageIds: created, propertyIds: undefined });
    }
  }
  if (touchedProps.size || fresh.length)
    await recomputeNow(
      [
        ...(touchedProps.size
          ? [{ databaseId, pageIds: allIds, propertyIds: [...touchedProps] }]
          : []),
        ...fresh,
        ...synced,
      ],
      { inline: true },
    );
  await enqueueMany(allIds.map((pageId) => ({ type: "index_page" as const, pageId })));
  if (created.length) await enqueue({ type: "materialise_shares", pageId: databaseId });

  if (createdOptions.size) publishSchemaChanged(actorId, databaseId);
  const touchedRows = [...patches.keys()];
  if (touchedRows.length > MAX_DELTA_ROWS) publishResync(actorId, databaseId);
  else if (touchedRows.length)
    publishRowsLazily(actorId, databaseId, async () => {
      const fresh = await loadRowsWithProps(touchedRows, databaseId, props);
      return fresh.map((row) =>
        createdSet.has(row.id)
          ? fullRecord(row)
          : changedRecord(row, Object.keys(patches.get(row.id) ?? {})),
      );
    });

  // An edit to a Mail database row (State, Labels…) is an action on that email. The writes
  // above skip the one-row path that tells Mail, so tell it here: this is the path the Mail
  // list's mark read, archive, trash, star and label buttons take.
  if (updated.length) {
    const { mailDbOwner, onMailRowEdited } = await import("../../mail/database");
    if (await mailDbOwner(databaseId))
      for (const pageId of updated)
        await onMailRowEdited(databaseId, pageId, patches.get(pageId) ?? {}, actorId);
  }

  return { updated, created };
}
