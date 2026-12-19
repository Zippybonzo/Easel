import { propertyType } from "@/database/properties/registry";
import type { PropertyDTO, SelectOptionDTO } from "@/database/types";
import { badRequest } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { inlineToPlain } from "@/lib/rich-text";
import { nowIso } from "@/lib/time";
import { and, eq, inArray } from "drizzle-orm";
import type { SessionUser } from "../../auth/session";
import { emitAutomationEvent } from "../../automations/emit";
import { propertyFileRefWrites, sessionUserById } from "../../files";
import { all, db } from "../client";
import {
  databases,
  pages,
  properties,
  propertyHistory,
  propertyValues,
  relations,
  selectOptions,
} from "../schema";
import { propertyMap } from "./database";
import { filesInWorkspace, workspaceOfPage } from "./lookup";
import { lookupContext } from "./lookup";
import { type RecomputeJob, recomputeNow } from "./recompute";

export type ValuePatch = Record<string, unknown>;

export type SetValuesResult = {
  applied: ValuePatch;
  createdOptions: SelectOptionDTO[];
  title?: string;
  /**
   * Rows on the other side of a two-way relation whose links this write changed: their
   * rollups need working out again. Done here unless `skipRecompute`, when the caller does.
   */
  synced: RecomputeJob[];
};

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

export async function setPropertyValues(
  pageId: string,
  databaseId: string,
  patch: ValuePatch,
  actorId: string | null,
  options: {
    skipHistory?: boolean;
    skipRecompute?: boolean;
    /** Work formulas and rollups out within this request (a person editing), not on the queue. */
    inline?: boolean;
    skipAutomations?: boolean;
    automationDepth?: number;
    props?: Map<string, PropertyDTO>;
    previousCache?: Record<string, unknown> | null;
    /** "mail": Mail mirroring its own state into a Mail database; not echoed back to Mail. */
    source?: "mail";
    /** The row was made in this request and has no stored values yet: nothing to read back. */
    fresh?: boolean;
  } = {},
): Promise<SetValuesResult> {
  const [props, existingRows, previousCache] = await Promise.all([
    options.props ?? propertyMap(databaseId),
    options.fresh ? ([] as StoredValue[]) : storedValues(pageId),
    options.previousCache !== undefined ? options.previousCache : storedCache(pageId),
  ]);
  const now = nowIso();
  const stmts: any[] = [];
  const createdOptions: SelectOptionDTO[] = [];
  const applied: ValuePatch = {};
  const changed: ValuePatch = {};
  let newTitle: string | undefined;
  let actor: SessionUser | null | undefined;
  const synced: RecomputeJob[] = [];

  const existing = new Map(
    existingRows.map((r) => [r.property_id, r.value_json ? JSON.parse(r.value_json) : null]),
  );

  for (const [propId, rawValue] of Object.entries(patch)) {
    const prop = props.get(propId);
    if (!prop) continue;
    const core = propertyType(prop.type);
    if (core.isComputed && !["formula", "rollup", "unique_id"].includes(prop.type)) continue;

    let value = rawValue;

    if (["select", "status", "multi_select"].includes(prop.type)) {
      const resolved = await resolveOptionRefs(prop, value, createdOptions, stmts, now);
      value = resolved;
    }

    const validated = core.validate(value, prop.config);
    if (!validated.ok) throw badRequest(`${prop.name}: ${validated.error}`);
    value = validated.value;

    if (prop.type === "files" && Array.isArray(value) && value.length) {
      const workspaceId = await workspaceOfPage(pageId);
      const allowed = workspaceId
        ? await filesInWorkspace(value as string[], workspaceId)
        : new Set<string>();
      value = (value as string[]).filter((id) => allowed.has(id));
    }

    if (prop.type === "unique_id" && !value) {
      value = await nextUniqueId(databaseId, prop.config.prefix ?? "");
    }

    const lookup = await lookupContext(new Map([[pageId, { [propId]: value }]]), props);
    const s = core.serialise(value as any, prop.config, { ...lookup, options: prop.options });

    stmts.push(
      db()
        .insert(propertyValues)
        .values({
          pageId,
          propertyId: propId,
          valueJson: s.json,
          valueText: s.text,
          valueNumber: s.number,
          valueDate: s.date,
          valueDateEnd: s.dateEnd,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [propertyValues.pageId, propertyValues.propertyId],
          set: {
            valueJson: s.json,
            valueText: s.text,
            valueNumber: s.number,
            valueDate: s.date,
            valueDateEnd: s.dateEnd,
            updatedAt: now,
          },
        }),
    );

    const old = existing.get(propId) ?? null;
    const differs = JSON.stringify(old) !== JSON.stringify(s.json);
    if (differs) changed[propId] = s.json;
    if (!options.skipHistory && differs) {
      stmts.push(
        db().insert(propertyHistory).values({
          id: newId(),
          pageId,
          propertyId: propId,
          oldValueJson: old,
          newValueJson: s.json,
          actorId,
          createdAt: now,
        }),
      );
    }

    if (prop.type === "relation") {
      stmts.push(
        ...(await relationStatements(pageId, prop, (value as string[]) ?? [], now, synced)),
      );
    }

    if (prop.type === "files") {
      if (actor === undefined) actor = await sessionUserById(actorId);
      stmts.push(
        ...(await propertyFileRefWrites(pageId, propId, (value as string[]) ?? [], actor)),
      );
    }

    if (prop.type === "title") {
      newTitle = inlineToPlain(value);
      stmts.push(
        db().update(pages).set({ title: newTitle, updatedAt: now }).where(eq(pages.id, pageId)),
      );
    }

    applied[propId] = value;
  }

  const cache = await buildCache(pageId, databaseId, applied, props, {
    rows: existingRows,
    previous: previousCache,
  });
  stmts.push(
    db()
      .update(pages)
      .set({
        propertiesCacheJson: cache,
        lastEditedBy: actorId,
        lastEditedAt: now,
        updatedAt: now,
      })
      .where(eq(pages.id, pageId)),
  );

  if (stmts.length) await db().batch(stmts as [any, ...any[]]);

  if (!options.skipRecompute && Object.keys(applied).length)
    await recomputeNow(
      [{ databaseId, pageIds: [pageId], propertyIds: Object.keys(applied) }, ...synced],
      { inline: options.inline },
    );

  if (!options.skipAutomations && Object.keys(changed).length)
    await emitAutomationEvent({
      databaseId,
      pageId,
      event: "property_edited",
      changes: changed,
      actorId,
      depth: options.automationDepth,
    });

  // An edit to a Mail database row (State, Labels…) is an action on that email.
  if (options.source !== "mail" && Object.keys(changed).length) {
    const { onMailRowEdited } = await import("../../mail/database");
    await onMailRowEdited(databaseId, pageId, changed, actorId ?? null);
  }

  return { applied, createdOptions, title: newTitle, synced };
}

async function resolveOptionRefs(
  prop: PropertyDTO,
  value: unknown,
  created: SelectOptionDTO[],
  stmts: any[],
  now: string,
): Promise<unknown> {
  const resolveOne = async (raw: string): Promise<string> => {
    const match = NEW_OPTION.exec(raw);
    if (!match) return raw;
    const name = match[1]!.trim();
    const existing = prop.options?.find((o) => o.name.toLowerCase() === name.toLowerCase());
    if (existing) return existing.id;
    const alreadyCreated = created.find((o) => o.name.toLowerCase() === name.toLowerCase() && o.id);
    if (alreadyCreated) return alreadyCreated.id;
    const id = newId();
    const known = [...(prop.options ?? []), ...created];
    const color = OPTION_COLORS[known.length % OPTION_COLORS.length]!;
    // After every option there is, as the bulk path and the options menu add them.
    const sortIndex = Math.max(0, ...known.map((o) => o.sortIndex)) + 1;
    const group = prop.type === "status" ? "todo" : null;
    created.push({ id, name, color, sortIndex, group });
    stmts.push(
      db().insert(selectOptions).values({
        id,
        propertyId: prop.id,
        name,
        color,
        sortIndex,
        group,
        createdAt: now,
        updatedAt: now,
      }),
    );
    return id;
  };

  if (Array.isArray(value)) {
    const out: string[] = [];
    for (const v of value) out.push(typeof v === "string" ? await resolveOne(v) : String(v));
    return out;
  }
  if (typeof value === "string") return value ? await resolveOne(value) : null;
  return value;
}

async function relationStatements(
  pageId: string,
  prop: PropertyDTO,
  targets: string[],
  now: string,
  followUps: RecomputeJob[] = [],
): Promise<any[]> {
  const stmts: any[] = [
    db()
      .delete(relations)
      .where(and(eq(relations.fromPageId, pageId), eq(relations.fromPropertyId, prop.id))),
  ];
  targets.forEach((toPageId, i) => {
    stmts.push(
      db()
        .insert(relations)
        .values({ fromPageId: pageId, fromPropertyId: prop.id, toPageId, sortIndex: i })
        .onConflictDoNothing(),
    );
  });

  if (prop.config?.twoWay && prop.config?.syncedPropertyId) {
    const synced = prop.config.syncedPropertyId as string;
    const previous = await all<{ to_page_id: string }>(
      "SELECT to_page_id FROM relations WHERE from_page_id = ? AND from_property_id = ?",
      [pageId, prop.id],
    );
    const affected = new Set([...previous.map((r) => r.to_page_id), ...targets]);
    const before = new Set(previous.map((r) => r.to_page_id));
    const moved = [...affected].filter((id) => before.has(id) !== targets.includes(id));
    if (moved.length && prop.config.targetDatabaseId)
      followUps.push({
        databaseId: prop.config.targetDatabaseId as string,
        pageIds: moved,
        propertyIds: [prop.config.syncedPropertyId as string],
      });
    for (const otherId of affected) {
      const shouldContain = targets.includes(otherId);
      if (shouldContain) {
        stmts.push(
          db()
            .insert(relations)
            .values({ fromPageId: otherId, fromPropertyId: synced, toPageId: pageId, sortIndex: 0 })
            .onConflictDoNothing(),
        );
      } else {
        stmts.push(
          db()
            .delete(relations)
            .where(
              and(
                eq(relations.fromPageId, otherId),
                eq(relations.fromPropertyId, synced),
                eq(relations.toPageId, pageId),
              ),
            ),
        );
      }
      const current = await all<{ to_page_id: string }>(
        "SELECT to_page_id FROM relations WHERE from_page_id = ? AND from_property_id = ? ORDER BY sort_index",
        [otherId, synced],
      );
      const next = shouldContain
        ? [...new Set([...current.map((r) => r.to_page_id), pageId])]
        : current.map((r) => r.to_page_id).filter((id) => id !== pageId);
      stmts.push(
        db()
          .insert(propertyValues)
          .values({
            pageId: otherId,
            propertyId: synced,
            valueJson: next,
            valueText: null,
            valueNumber: next.length,
            valueDate: null,
            valueDateEnd: null,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: [propertyValues.pageId, propertyValues.propertyId],
            set: { valueJson: next, valueNumber: next.length, updatedAt: now },
          }),
      );
    }
  }
  return stmts;
}

export async function nextUniqueId(
  databaseId: string,
  prefix: string,
): Promise<{ prefix: string; number: number }> {
  const rows = await all<{ next_id: number }>(
    "UPDATE databases SET next_id = next_id + 1 WHERE page_id = ? RETURNING next_id",
    [databaseId],
  );
  const next = rows[0]?.next_id ?? 1;
  return { prefix, number: Math.round(next) - 1 };
}

type StoredValue = { property_id: string; value_text: string | null; value_json: string | null };

function storedValues(pageId: string): Promise<StoredValue[]> {
  return all<StoredValue>(
    "SELECT property_id, value_text, value_json FROM property_values WHERE page_id = ?",
    [pageId],
  );
}

async function storedCache(pageId: string): Promise<Record<string, unknown> | null> {
  const page = await all<{ properties_cache_json: string | null }>(
    "SELECT properties_cache_json FROM pages WHERE id = ?",
    [pageId],
  );
  return page[0]?.properties_cache_json ? JSON.parse(page[0].properties_cache_json) : null;
}

export async function buildCache(
  pageId: string,
  databaseId: string,
  applied: ValuePatch,
  props: Map<string, PropertyDTO>,
  loaded: { rows?: StoredValue[]; previous?: Record<string, unknown> | null } = {},
): Promise<Record<string, unknown>> {
  const [rows, stored] = await Promise.all([
    loaded.rows ?? storedValues(pageId),
    loaded.previous !== undefined ? loaded.previous : storedCache(pageId),
  ]);
  const previous = stored ?? {};
  const cache: Record<string, unknown> = { __is_template: previous.__is_template === true };
  for (const r of rows) {
    if (!props.has(r.property_id)) continue;
    cache[r.property_id] = r.value_text ?? (r.value_json ? JSON.parse(r.value_json) : null);
  }
  for (const [propId, value] of Object.entries(applied)) {
    const prop = props.get(propId);
    if (!prop) continue;
    const core = propertyType(prop.type);
    cache[propId] = core.toText(value as any, prop.config, { options: prop.options });
  }
  return cache;
}

export async function deletePropertyValues(pageId: string): Promise<void> {
  await db().batch([
    db().delete(propertyValues).where(eq(propertyValues.pageId, pageId)),
    db().delete(relations).where(eq(relations.fromPageId, pageId)),
    db().delete(relations).where(eq(relations.toPageId, pageId)),
  ] as [any, ...any[]]);
}

export async function propertiesOf(databaseId: string): Promise<PropertyDTO[]> {
  return [...(await propertyMap(databaseId)).values()];
}

export { databases, properties, inArray };
