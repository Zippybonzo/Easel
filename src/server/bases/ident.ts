/**
 * Every SQL identifier in a base is built here from server-generated ULIDs. Nothing a person
 * types ever reaches an identifier: names live in `_fields.name`, values are bound parameters.
 */

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const LOGICAL =
  /^(?:_[a-z]{2,20}|[tlxo]_[0-9a-hjkmnp-tv-z]{26}|i_[0-9a-hjkmnp-tv-z]{26}_[0-9a-hjkmnp-tv-z]{26})$/;
const PHYSICAL =
  /^(?:bx_[0-9a-hjkmnp-tv-z]{26}_)?(?:_[a-z]{2,20}|[tlxo]_[0-9a-hjkmnp-tv-z]{26}|i_[0-9a-hjkmnp-tv-z]{26}_[0-9a-hjkmnp-tv-z]{26})$/;
const COLUMN =
  /^(?:c_[0-9a-hjkmnp-tv-z]{26}|id|_created_at|_updated_at|_created_by|_updated_by|a|b)$/;

export class IdentifierError extends Error {}

export function assertId(id: unknown): string {
  if (typeof id !== "string" || !ULID.test(id)) throw new IdentifierError("invalid identifier");
  return id;
}

export const isUlid = (id: unknown): id is string => typeof id === "string" && ULID.test(id);

/** Logical name of a record table. */
export const tableName = (tableId: string) => `t_${assertId(tableId).toLowerCase()}`;
/** Logical name of a link field's junction table (keyed by the owning field). */
export const junctionName = (fieldId: string) => `l_${assertId(fieldId).toLowerCase()}`;
/** Logical name of the index behind a table's own row order. */
export const orderIndexName = (tableId: string) => `o_${assertId(tableId).toLowerCase()}`;
/** Logical name of an index on one field. */
export const indexName = (tableId: string, fieldId: string) =>
  `i_${assertId(tableId).toLowerCase()}_${assertId(fieldId).toLowerCase()}`;
export const columnName = (fieldId: string) => `c_${assertId(fieldId).toLowerCase()}`;

export function prefixFor(baseId: string, shared: boolean): string {
  return shared ? `bx_${assertId(baseId).toLowerCase()}_` : "";
}

/** Quotes a physical table name after checking its shape. */
export function quoteTable(prefix: string, logical: string): string {
  if (!LOGICAL.test(logical)) throw new IdentifierError("invalid table identifier");
  const physical = `${prefix}${logical}`;
  if (!PHYSICAL.test(physical)) throw new IdentifierError("invalid table identifier");
  return `"${physical}"`;
}

export function quoteColumn(column: string): string {
  if (!COLUMN.test(column)) throw new IdentifierError("invalid column identifier");
  return `"${column}"`;
}

/** Table alias used inside compiled queries; only these fixed shapes are produced. */
export function alias(depth: number): string {
  if (!Number.isInteger(depth) || depth < 0 || depth > 9) throw new IdentifierError("bad alias");
  return depth === 0 ? "r" : `o${depth}`;
}
