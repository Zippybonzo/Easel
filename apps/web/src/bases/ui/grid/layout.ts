import type { BaseField, BaseTable, GroupInfo, ViewConfig } from "../../types";

export const GUTTER = 76;
export const HEADER_H = 34;
export const FOOTER_H = 34;
export const GROUP_H = 44;
export const ADD_ROW_H = 34;
export const ADD_COL_W = 44;

const DEFAULT_WIDTH: Partial<Record<BaseField["type"], number>> = {
  checkbox: 100,
  number: 120,
  currency: 130,
  percent: 110,
  rating: 130,
  autonumber: 100,
  count: 100,
  date: 150,
  created_time: 170,
  modified_time: 170,
  long_text: 260,
  multi_select: 220,
  link: 220,
  lookup: 200,
  attachment: 180,
  user: 170,
  button: 120,
};

export function widthOf(field: BaseField, config: ViewConfig, primary: boolean): number {
  return config.widths?.[field.id] ?? (primary ? 240 : (DEFAULT_WIDTH[field.type] ?? 180));
}

/** The view's visible fields in order, primary first. */
export function visibleFields(
  fields: BaseField[],
  table: BaseTable | undefined,
  config: ViewConfig,
): BaseField[] {
  const hidden = new Set(config.hidden ?? []);
  const order = config.order ?? [];
  const rank = (f: BaseField) => {
    const i = order.indexOf(f.id);
    return i >= 0 ? i : 10_000 + f.position;
  };
  const primary = fields.find((f) => f.id === table?.primaryFieldId);
  const rest = fields
    .filter((f) => f.id !== primary?.id && !hidden.has(f.id))
    .sort((a, b) => rank(a) - rank(b));
  return primary ? [primary, ...rest] : rest;
}

/** How many fields a card shows under its title until someone chooses for themselves. */
export const DEFAULT_CARD_FIELDS = 4;

/**
 * The fields a board or gallery card can show, and which are switched off. A view nobody has
 * configured shows the first few; from the first change on, `config.hidden` says exactly.
 */
export function cardFieldState(
  fields: BaseField[],
  table: BaseTable | undefined,
  config: ViewConfig,
  type: "kanban" | "gallery",
): { candidates: BaseField[]; hidden: Set<string>; shown: BaseField[] } {
  // The field a board stacks by, or a gallery's cover, is already drawn by the view itself.
  const taken = type === "kanban" ? config.stackFieldId : config.coverFieldId;
  const candidates = fields.filter(
    (f) => f.id !== table?.primaryFieldId && f.id !== taken && f.type !== "button",
  );
  const hidden = config.hidden
    ? new Set(config.hidden)
    : new Set(candidates.slice(DEFAULT_CARD_FIELDS).map((f) => f.id));
  return { candidates, hidden, shown: candidates.filter((f) => !hidden.has(f.id)) };
}

export type Item =
  | { kind: "row"; index: number }
  | {
      kind: "group";
      group: number;
      key: unknown;
      count: number;
      values?: GroupInfo["values"];
      start: number;
      collapsed: boolean;
    }
  | { kind: "add" };

/** Rows interleaved with group headers; rows keep their global positions in the query order. */
export function buildItems(
  total: number,
  groups: GroupInfo[] | null,
  collapsed: ReadonlySet<string>,
  canAdd: boolean,
): Item[] | null {
  if (!groups) return null;
  const items: Item[] = [];
  let start = 0;
  groups.forEach((g, i) => {
    const key = groupKey(g.key);
    const isCollapsed = collapsed.has(key);
    items.push({
      kind: "group",
      group: i,
      key: g.key,
      count: g.count,
      values: g.values,
      start,
      collapsed: isCollapsed,
    });
    if (!isCollapsed)
      for (let r = start; r < start + g.count; r++) items.push({ kind: "row", index: r });
    start += g.count;
  });
  if (canAdd) items.push({ kind: "add" });
  void total;
  return items;
}

export const groupKey = (key: unknown) => (key === null || key === undefined ? "∅" : String(key));

export function columnLefts(widths: number[]): number[] {
  const out: number[] = [];
  let x = GUTTER;
  for (const w of widths) {
    out.push(x);
    x += w;
  }
  return out;
}
