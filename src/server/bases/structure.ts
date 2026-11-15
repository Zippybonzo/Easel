import type {
  BaseField,
  BaseView,
  FieldConfig,
  FieldType,
  SelectOption,
  ViewConfig,
  ViewType,
} from "@/bases/types";
import {
  FIELD_TYPES,
  MAX_FIELDS_PER_TABLE,
  MAX_OPTIONS,
  MAX_TABLES_PER_BASE,
  ROLLUP_FNS,
  STORED_TYPES,
} from "@/bases/types";
import { notionColors } from "@/lib/colors";
import { badRequest, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { compileFormula } from "@/server/formulas";
import { convertStatements } from "./convert";
import { formulaTypes } from "./formula";
import { formulaKind, refreshTableSoon, scheduleTableRecompute } from "./formula-store";
import {
  assertId,
  columnName,
  indexName,
  junctionName,
  orderIndexName,
  quoteColumn,
  tableName,
} from "./ident";
import { publishBaseDelta } from "./publish";
import { type OpenBase, bumpBaseRevision } from "./registry";
import { fieldsOf, invalidateSchema, loadSchema } from "./schema";
import type { Statement } from "./store";

const now = () => nowIso();

async function refresh(
  open: OpenBase,
  kind: "schema" | "views" = "schema",
  scope = "*",
): Promise<void> {
  invalidateSchema(open.base.id);
  // Bumping the base's revision is what tells other isolates their cached schema is stale.
  open.base.updatedAt = await bumpBaseRevision(open.base);
  open.schema = await loadSchema(open.base.id, open.store, open.base.updatedAt);
  publishBaseDelta(open.base.id, open.userId, { scope, kind });
}

const T = (open: OpenBase, logical: string) => open.store.table(logical);

/**
 * A table's own row order is `coalesce(_pos, id)`: records sit in creation order until someone
 * drags one, and only moved records carry a `_pos`. The expression index keeps that order as
 * cheap to page through as the primary key.
 */
export const rowOrderIndexDdl = (open: OpenBase, tableId: string): Statement => ({
  sql: `CREATE INDEX IF NOT EXISTS ${T(open, orderIndexName(tableId))} ON ${T(open, tableName(tableId))} (coalesce("_pos", "id"), "id")`,
});

function recordTableDdl(open: OpenBase, tableId: string): Statement[] {
  const t = T(open, tableName(tableId));
  return [
    {
      sql: `CREATE TABLE IF NOT EXISTS ${t} ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "_created_at" TEXT NOT NULL, "_updated_at" TEXT NOT NULL, "_created_by" TEXT, "_updated_by" TEXT, "_pos" REAL)`,
    },
    rowOrderIndexDdl(open, tableId),
  ];
}

/** Brings a base created before `_pos` existed up to the current layout. Safe to repeat. */
export async function upgradeStorage(open: OpenBase): Promise<void> {
  if (open.schema.version < 2) await upgradeRowOrder(open);
  if (open.schema.version < 3) await upgradeFormulaColumns(open);
  if (open.schema.version < 4) await upgradeApps(open);
}

/**
 * Version 4 groups interface pages into apps. The pages a base already has become its first
 * app, named after the base, so nothing a person built goes missing.
 */
async function upgradeApps(open: OpenBase): Promise<void> {
  const { appsDdl } = await import("./schema");
  await open.store.batch([appsDdl(open.store)]);
  await open.store
    .run(`ALTER TABLE ${T(open, "_interfaces")} ADD COLUMN app_id TEXT`)
    .catch(() => {});
  const { adoptLoosePages } = await import("./apps");
  await adoptLoosePages(open);
  await open.store.run(
    `INSERT OR REPLACE INTO ${T(open, "_meta")} (key, value) VALUES ('schema_version', '4')`,
  );
  open.schema.version = 4;
  invalidateSchema(open.base.id);
}

async function upgradeRowOrder(open: OpenBase): Promise<void> {
  for (const table of open.schema.tables) {
    const t = T(open, tableName(table.id));
    // No "ADD COLUMN IF NOT EXISTS" in SQLite: an earlier, interrupted upgrade may have got
    // this far already, and a duplicate-column error then means there is nothing to do.
    await open.store.run(`ALTER TABLE ${t} ADD COLUMN "_pos" REAL`).catch(() => {});
    await open.store.batch([rowOrderIndexDdl(open, table.id)]);
  }
  await open.store.run(
    `INSERT OR REPLACE INTO ${T(open, "_meta")} (key, value) VALUES ('schema_version', '2')`,
  );
  open.schema.version = 2;
  invalidateSchema(open.base.id);
}

/** Version 3 gave formula fields a column for their last results (see formula-store.ts). */
async function upgradeFormulaColumns(open: OpenBase): Promise<void> {
  const formulas = open.schema.fields.filter((f) => f.type === "formula");
  for (const field of formulas) {
    await open.store
      .run(
        `ALTER TABLE ${T(open, tableName(field.tableId))} ADD COLUMN ${quoteColumn(columnName(field.id))}`,
      )
      .catch(() => {});
    const others = fieldsOf(open.schema, field.tableId).filter((f) => f.id !== field.id);
    const compiled = compileFormula(field.config.expression ?? "", formulaTypes(others));
    field.config.resultKind = compiled.ok ? formulaKind(compiled.compiled.resultType) : "text";
    await open.store.run(`UPDATE ${T(open, "_fields")} SET config = ? WHERE id = ?`, [
      JSON.stringify(field.config),
      field.id,
    ]);
  }
  await open.store.run(
    `INSERT OR REPLACE INTO ${T(open, "_meta")} (key, value) VALUES ('schema_version', '3')`,
  );
  open.schema.version = 3;
  invalidateSchema(open.base.id);
  for (const tableId of new Set(formulas.map((f) => f.tableId)))
    await scheduleTableRecompute(open, tableId);
}

/** Field types with a physical column: stored values, and a formula's last results. */
const ownsColumn = (type: FieldType) => STORED_TYPES.has(type) || type === "formula";

export function requireTable(open: OpenBase, tableId: string) {
  const table = open.schema.tables.find((t) => t.id === tableId);
  if (!table) throw notFound("Table not found");
  return table;
}

export function requireField(open: OpenBase, fieldId: string, tableId?: string) {
  const field = open.schema.fields.find((f) => f.id === fieldId);
  if (!field || (tableId && field.tableId !== tableId)) throw notFound("Field not found");
  return field;
}

export function requireView(open: OpenBase, viewId: string) {
  const view = open.schema.views.find((v) => v.id === viewId);
  if (!view) throw notFound("View not found");
  return view;
}

const uniqueName = (taken: string[], wanted: string): string => {
  const lower = new Set(taken.map((n) => n.trim().toLowerCase()));
  const base = wanted.trim() || "Untitled";
  if (!lower.has(base.toLowerCase())) return base;
  for (let i = 2; i < 1000; i++) {
    const candidate = `${base} ${i}`;
    if (!lower.has(candidate.toLowerCase())) return candidate;
  }
  return `${base} ${newId().slice(-4)}`;
};

export async function createTable(
  open: OpenBase,
  input: { name: string; primaryName?: string; primaryType?: FieldType },
): Promise<{ tableId: string; primaryFieldId: string; viewId: string }> {
  if (open.schema.tables.length >= MAX_TABLES_PER_BASE)
    throw badRequest(`A base can have at most ${MAX_TABLES_PER_BASE} tables`);
  const tableId = newId();
  const primaryFieldId = newId();
  const viewId = newId();
  const position = Math.max(0, ...open.schema.tables.map((t) => t.position)) + 1;
  const name = uniqueName(
    open.schema.tables.map((t) => t.name),
    input.name,
  );
  const primaryType =
    input.primaryType &&
    ["text", "long_text", "email", "url", "phone", "number", "date"].includes(input.primaryType)
      ? input.primaryType
      : "text";
  await open.store.batch([
    ...recordTableDdl(open, tableId),
    {
      sql: `ALTER TABLE ${T(open, tableName(tableId))} ADD COLUMN ${quoteColumn(columnName(primaryFieldId))}`,
    },
    {
      sql: `INSERT INTO ${T(open, "_tables")} (id, name, position, primary_field_id, created_at) VALUES (?, ?, ?, ?, ?)`,
      params: [tableId, name, position, primaryFieldId, now()],
    },
    {
      sql: `INSERT INTO ${T(open, "_fields")} (id, table_id, name, type, config, position, created_at) VALUES (?, ?, ?, ?, '{}', 0, ?)`,
      params: [primaryFieldId, tableId, input.primaryName?.trim() || "Name", primaryType, now()],
    },
    {
      sql: `INSERT INTO ${T(open, "_views")} (id, table_id, name, type, position, config) VALUES (?, ?, 'Grid view', 'grid', 0, '{}')`,
      params: [viewId, tableId],
    },
  ]);
  await refresh(open);
  return { tableId, primaryFieldId, viewId };
}

export async function updateTable(
  open: OpenBase,
  tableId: string,
  patch: { name?: string; position?: number; primaryFieldId?: string; icon?: string | null },
): Promise<void> {
  const table = requireTable(open, tableId);
  if (patch.primaryFieldId) {
    const field = requireField(open, patch.primaryFieldId, tableId);
    if (!STORED_TYPES.has(field.type) && field.type !== "autonumber" && field.type !== "formula")
      throw badRequest("That field cannot be the primary field");
  }
  const name =
    patch.name !== undefined
      ? uniqueName(
          open.schema.tables.filter((t) => t.id !== tableId).map((t) => t.name),
          patch.name,
        )
      : table.name;
  await open.store.run(
    `UPDATE ${T(open, "_tables")} SET name = ?, position = ?, primary_field_id = ?, icon = ? WHERE id = ?`,
    [
      name,
      patch.position ?? table.position,
      patch.primaryFieldId ?? table.primaryFieldId,
      patch.icon === undefined ? (table.icon ?? null) : patch.icon,
      tableId,
    ],
  );
  await refresh(open);
}

export async function deleteTable(open: OpenBase, tableId: string): Promise<void> {
  requireTable(open, tableId);
  if (open.schema.tables.length <= 1) throw badRequest("A base needs at least one table");
  const statements: Statement[] = [];
  // Links into or out of this table: drop junctions and the inverse fields elsewhere.
  for (const f of open.schema.fields) {
    if (f.type !== "link") continue;
    const touches = f.tableId === tableId || f.config.tableId === tableId;
    if (!touches) continue;
    if (f.config.junction === f.id)
      statements.push({ sql: `DROP TABLE IF EXISTS ${T(open, junctionName(f.id))}` });
    if (f.tableId !== tableId)
      statements.push({ sql: `DELETE FROM ${T(open, "_fields")} WHERE id = ?`, params: [f.id] });
  }
  statements.push(
    { sql: `DROP TABLE IF EXISTS ${T(open, tableName(tableId))}` },
    { sql: `DELETE FROM ${T(open, "_fields")} WHERE table_id = ?`, params: [tableId] },
    { sql: `DELETE FROM ${T(open, "_views")} WHERE table_id = ?`, params: [tableId] },
    { sql: `DELETE FROM ${T(open, "_forms")} WHERE table_id = ?`, params: [tableId] },
    { sql: `DELETE FROM ${T(open, "_syncs")} WHERE table_id = ?`, params: [tableId] },
    { sql: `DELETE FROM ${T(open, "_files")} WHERE table_id = ?`, params: [tableId] },
    { sql: `DELETE FROM ${T(open, "_tables")} WHERE id = ?`, params: [tableId] },
  );
  await open.store.batch(statements);
  await refresh(open);
}

const zColor = (c: unknown) =>
  typeof c === "string" && (notionColors as readonly string[]).includes(c) ? c : "default";

export function normaliseOptions(options: unknown): SelectOption[] {
  if (!Array.isArray(options)) return [];
  const seen = new Set<string>();
  const out: SelectOption[] = [];
  for (const raw of options.slice(0, MAX_OPTIONS)) {
    if (!raw || typeof raw !== "object") continue;
    const name = String((raw as any).name ?? "")
      .trim()
      .slice(0, 200);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const id =
      typeof (raw as any).id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test((raw as any).id)
        ? (raw as any).id
        : newId();
    out.push({ id, name, color: zColor((raw as any).color) });
  }
  return out;
}

const OPTION_COLORS = notionColors.filter((c) => c !== "default");
export const nextOptionColor = (i: number) => OPTION_COLORS[i % OPTION_COLORS.length]!;

/** Validates a field's config for its type against the current schema. */
export function normaliseConfig(
  open: OpenBase,
  tableId: string,
  type: FieldType,
  raw: FieldConfig,
  fieldId: string | null,
): FieldConfig {
  const c = raw ?? {};
  const clampInt = (v: unknown, lo: number, hi: number, d?: number) => {
    // "No value" is the default, not zero: `Number(null)` and `Number("")` are both 0.
    if (v === null || v === undefined || v === "") return d;
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : d;
  };
  switch (type) {
    case "number":
    case "percent":
      return { precision: clampInt(c.precision, 0, 8), thousands: c.thousands !== false };
    case "currency":
      return {
        precision: clampInt(c.precision, 0, 8, 2),
        symbol: String(c.symbol ?? "$").slice(0, 5) || "$",
      };
    case "rating":
      return { max: clampInt(c.max, 1, 10, 5) };
    case "date":
    case "created_time":
    case "modified_time":
      return {
        includeTime: type === "date" ? !!c.includeTime : c.includeTime !== false,
        dateFormat: ["iso", "local", "us", "eu"].includes(c.dateFormat as string)
          ? c.dateFormat
          : "local",
      };
    case "single_select":
    case "multi_select":
      return { options: normaliseOptions(c.options) };
    case "user":
      return { multiple: !!c.multiple };
    case "link": {
      const target = String(c.tableId ?? "");
      if (!open.schema.tables.some((t) => t.id === target))
        throw badRequest("Pick a table to link to");
      return {
        tableId: target,
        inverseFieldId: c.inverseFieldId ?? null,
        junction: c.junction,
        side: c.side === "b" ? "b" : "a",
      };
    }
    case "lookup":
    case "rollup":
    case "count": {
      const link = open.schema.fields.find(
        (f) => f.id === c.linkFieldId && f.tableId === tableId && f.type === "link",
      );
      if (!link) throw badRequest("Pick a link field in this table");
      if (type === "count") return { linkFieldId: link.id };
      const target = open.schema.fields.find(
        (f) => f.id === c.fieldId && f.tableId === link.config.tableId,
      );
      if (!target) throw badRequest("Pick a field in the linked table");
      if (target.id === fieldId) throw badRequest("A field cannot look itself up");
      if (type === "lookup") return { linkFieldId: link.id, fieldId: target.id };
      const fn = ROLLUP_FNS.includes(c.fn as never) ? c.fn : "sum";
      return {
        linkFieldId: link.id,
        fieldId: target.id,
        fn,
        precision: clampInt(c.precision, 0, 8),
      };
    }
    case "formula": {
      const expression = String(c.expression ?? "").slice(0, 5000);
      const fields = fieldsOf(open.schema, tableId).filter((f) => f.id !== fieldId);
      const compiled = compileFormula(expression, formulaTypes(fields));
      if (!compiled.ok) throw badRequest(`Formula error: ${compiled.error.message}`);
      return {
        expression,
        resultKind: formulaKind(compiled.compiled.resultType),
        precision: clampInt(c.precision, 0, 8),
      };
    }
    case "button":
      return {
        label: String(c.label ?? "Run").slice(0, 60) || "Run",
        automationId: typeof c.automationId === "string" ? assertId(c.automationId) : null,
        color: zColor(c.color),
      };
    default:
      return {};
  }
}

const storedCount = (open: OpenBase, tableId: string) =>
  fieldsOf(open.schema, tableId).filter((f) => STORED_TYPES.has(f.type)).length;

export async function createField(
  open: OpenBase,
  tableId: string,
  input: { name: string; type: FieldType; config?: FieldConfig; description?: string },
): Promise<BaseField> {
  requireTable(open, tableId);
  if (!FIELD_TYPES.includes(input.type)) throw badRequest("Unknown field type");
  if (STORED_TYPES.has(input.type) && storedCount(open, tableId) >= MAX_FIELDS_PER_TABLE)
    throw badRequest(`A table can have at most ${MAX_FIELDS_PER_TABLE} stored fields`);
  const id = newId();
  const config = normaliseConfig(open, tableId, input.type, input.config ?? {}, id);
  if (input.description) config.description = input.description.slice(0, 1000);
  const siblings = fieldsOf(open.schema, tableId);
  const name = uniqueName(
    siblings.map((f) => f.name),
    input.name,
  );
  const position = Math.max(0, ...siblings.map((f) => f.position)) + 1;
  const statements: Statement[] = [];
  if (ownsColumn(input.type))
    statements.push({
      sql: `ALTER TABLE ${T(open, tableName(tableId))} ADD COLUMN ${quoteColumn(columnName(id))}`,
    });
  if (input.type === "link") {
    const target = config.tableId!;
    config.junction = id;
    config.side = "a";
    statements.push(
      {
        sql: `CREATE TABLE IF NOT EXISTS ${T(open, junctionName(id))} ("a" INTEGER NOT NULL, "b" INTEGER NOT NULL, PRIMARY KEY ("a", "b")) WITHOUT ROWID`,
      },
      {
        sql: `CREATE INDEX IF NOT EXISTS ${T(open, `x_${id.toLowerCase()}`)} ON ${T(open, junctionName(id))} ("b", "a")`,
      },
    );
    if (target !== tableId) {
      const inverseId = newId();
      config.inverseFieldId = inverseId;
      const targetFields = fieldsOf(open.schema, target);
      const table = requireTable(open, tableId);
      statements.push({
        sql: `INSERT INTO ${T(open, "_fields")} (id, table_id, name, type, config, position, created_at) VALUES (?, ?, ?, 'link', ?, ?, ?)`,
        params: [
          inverseId,
          target,
          uniqueName(
            targetFields.map((f) => f.name),
            table.name,
          ),
          JSON.stringify({ tableId, inverseFieldId: id, junction: id, side: "b" }),
          Math.max(0, ...targetFields.map((f) => f.position)) + 1,
          now(),
        ],
      });
    } else config.inverseFieldId = null;
  }
  statements.push({
    sql: `INSERT INTO ${T(open, "_fields")} (id, table_id, name, type, config, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    params: [id, tableId, name, input.type, JSON.stringify(config), position, now()],
  });
  await open.store.batch(statements);
  await refresh(open);
  if (input.type === "formula") await refreshTableSoon(open, tableId);
  return requireField(open, id);
}

export async function updateField(
  open: OpenBase,
  fieldId: string,
  patch: { name?: string; type?: FieldType; config?: FieldConfig; position?: number },
): Promise<BaseField> {
  const field = requireField(open, fieldId);
  const table = requireTable(open, field.tableId);
  const nextType = patch.type ?? field.type;
  if (!FIELD_TYPES.includes(nextType)) throw badRequest("Unknown field type");
  if (field.id === table.primaryFieldId && nextType !== field.type) {
    const ok = [
      "text",
      "long_text",
      "email",
      "url",
      "phone",
      "number",
      "date",
      "autonumber",
      "formula",
      "single_select",
    ];
    if (!ok.includes(nextType)) throw badRequest("The primary field cannot be that type");
  }
  if (nextType !== field.type && (field.type === "link" || nextType === "link"))
    throw badRequest("Link fields cannot be converted; create a new field instead");
  const mergedConfig = patch.config ? { ...field.config, ...patch.config } : field.config;
  const config =
    patch.config || nextType !== field.type
      ? {
          ...normaliseConfig(open, field.tableId, nextType, mergedConfig, field.id),
          ...(field.type === "link"
            ? {
                junction: field.config.junction,
                side: field.config.side,
                inverseFieldId: field.config.inverseFieldId,
              }
            : {}),
        }
      : field.config;
  if (mergedConfig.description !== undefined)
    config.description = String(mergedConfig.description ?? "").slice(0, 1000) || undefined;
  if (field.type === "link") config.tableId = field.config.tableId;

  const name =
    patch.name !== undefined
      ? uniqueName(
          fieldsOf(open.schema, field.tableId)
            .filter((f) => f.id !== fieldId)
            .map((f) => f.name),
          patch.name,
        )
      : field.name;

  const statements: Statement[] = [];
  if (nextType !== field.type) {
    const wasStored = ownsColumn(field.type);
    const isStoredNow = ownsColumn(nextType);
    if (!wasStored && isStoredNow) {
      if (storedCount(open, field.tableId) >= MAX_FIELDS_PER_TABLE)
        throw badRequest(`A table can have at most ${MAX_FIELDS_PER_TABLE} stored fields`);
      statements.push({
        sql: `ALTER TABLE ${T(open, tableName(field.tableId))} ADD COLUMN ${quoteColumn(columnName(field.id))}`,
      });
    } else if (wasStored && isStoredNow && (field.type === "formula" || nextType === "formula")) {
      // A formula's column holds computed results, not values to convert: start it empty.
      statements.push(
        { sql: `DROP INDEX IF EXISTS ${T(open, indexName(field.tableId, field.id))}` },
        {
          sql: `UPDATE ${T(open, tableName(field.tableId))} SET ${quoteColumn(columnName(field.id))} = NULL`,
        },
      );
    } else if (wasStored && isStoredNow) {
      const next: BaseField = { ...field, type: nextType, config };
      const converted = await convertStatements(open, field, next);
      statements.push(...converted.statements);
      if (converted.config) Object.assign(config, converted.config);
    } else if (wasStored && !isStoredNow) {
      statements.push(
        { sql: `DROP INDEX IF EXISTS ${T(open, indexName(field.tableId, field.id))}` },
        {
          sql: `ALTER TABLE ${T(open, tableName(field.tableId))} DROP COLUMN ${quoteColumn(columnName(field.id))}`,
        },
      );
    }
  }
  statements.push({
    sql: `UPDATE ${T(open, "_fields")} SET name = ?, type = ?, config = ?, position = ? WHERE id = ?`,
    params: [name, nextType, JSON.stringify(config), patch.position ?? field.position, fieldId],
  });
  await open.store.batch(statements);
  await refresh(open);
  // Formulas read fields by name and type, so any change to one can change their results.
  await refreshTableSoon(open, field.tableId);
  return requireField(open, fieldId);
}

export async function deleteField(open: OpenBase, fieldId: string): Promise<void> {
  const field = requireField(open, fieldId);
  const table = requireTable(open, field.tableId);
  if (table.primaryFieldId === fieldId) throw badRequest("The primary field cannot be deleted");
  const statements: Statement[] = [];
  if (ownsColumn(field.type))
    statements.push(
      { sql: `DROP INDEX IF EXISTS ${T(open, indexName(field.tableId, field.id))}` },
      {
        sql: `ALTER TABLE ${T(open, tableName(field.tableId))} DROP COLUMN ${quoteColumn(columnName(field.id))}`,
      },
    );
  if (field.type === "link") {
    const junctionOwner = field.config.junction ?? field.id;
    statements.push({ sql: `DROP TABLE IF EXISTS ${T(open, junctionName(junctionOwner))}` });
    const inverse = field.config.inverseFieldId;
    if (inverse)
      statements.push({ sql: `DELETE FROM ${T(open, "_fields")} WHERE id = ?`, params: [inverse] });
  }
  statements.push({ sql: `DELETE FROM ${T(open, "_fields")} WHERE id = ?`, params: [fieldId] });
  await open.store.batch(statements);
  await refresh(open);
  await refreshTableSoon(open, field.tableId);
}

/** Creates an index on a field's column so sorts and filters on it stay fast at scale. */
export async function ensureIndexes(open: OpenBase, tableId: string, fieldIds: string[]) {
  const statements: Statement[] = [];
  for (const id of new Set(fieldIds)) {
    const field = open.schema.fields.find((f) => f.id === id && f.tableId === tableId);
    if (!field || !STORED_TYPES.has(field.type)) continue;
    if (["long_text", "attachment"].includes(field.type)) continue;
    statements.push({
      sql: `CREATE INDEX IF NOT EXISTS ${T(open, indexName(tableId, id))} ON ${T(open, tableName(tableId))} (${quoteColumn(columnName(id))})`,
    });
  }
  if (statements.length) await open.store.batch(statements);
}

export const zViewTypes: ViewType[] = ["grid", "kanban", "gallery", "calendar"];

export async function createView(
  open: OpenBase,
  tableId: string,
  input: { name: string; type: ViewType; config?: ViewConfig; afterViewId?: string },
): Promise<BaseView> {
  requireTable(open, tableId);
  const id = newId();
  const siblings = open.schema.views.filter((v) => v.tableId === tableId);
  const position = Math.max(0, ...siblings.map((v) => v.position)) + 1;
  await open.store.run(
    `INSERT INTO ${T(open, "_views")} (id, table_id, name, type, position, config) VALUES (?, ?, ?, ?, ?, ?)`,
    [
      id,
      tableId,
      uniqueName(
        siblings.map((v) => v.name),
        input.name,
      ),
      input.type,
      position,
      JSON.stringify(input.config ?? {}),
    ],
  );
  await refresh(open, "views");
  return requireView(open, id);
}

export async function updateView(
  open: OpenBase,
  viewId: string,
  patch: { name?: string; config?: ViewConfig; position?: number },
): Promise<BaseView> {
  const view = requireView(open, viewId);
  const config = patch.config ? { ...view.config, ...patch.config } : view.config;
  await open.store.run(
    `UPDATE ${T(open, "_views")} SET name = ?, config = ?, position = ? WHERE id = ?`,
    [
      patch.name?.trim() ? patch.name.trim().slice(0, 120) : view.name,
      JSON.stringify(config),
      patch.position ?? view.position,
      viewId,
    ],
  );
  await refresh(open, "views");
  const fieldIds = [
    ...(config.sorts ?? []).map((s) => s.fieldId),
    ...(config.groupBy ? [config.groupBy.fieldId] : []),
  ];
  await ensureIndexes(open, view.tableId, fieldIds).catch((e) => console.error("index", e));
  return requireView(open, viewId);
}

export async function deleteView(open: OpenBase, viewId: string): Promise<void> {
  const view = requireView(open, viewId);
  if (open.schema.views.filter((v) => v.tableId === view.tableId).length <= 1)
    throw badRequest("A table needs at least one view");
  await open.store.run(`DELETE FROM ${T(open, "_views")} WHERE id = ?`, [viewId]);
  await refresh(open, "views");
}

export { refresh as refreshSchema };
