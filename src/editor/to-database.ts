import { inlineToPlain } from "@/lib/rich-text";

/**
 * What "Turn into database" sends the server: the columns and the rows of a simple table, or
 * of a run of list lines. The server works out each column's type from its values.
 */
export type DatabaseDraft = {
  title: string;
  columns: { name: string; type?: "checkbox" }[];
  rows: string[][];
};

export const DRAFT_MAX_ROWS = 200;
export const DRAFT_MAX_COLUMNS = 30;
const CELL_MAX = 2000;

/** Blocks a list of lines can be made of: each becomes a row, its text the row's name. */
const LINE_TYPES = new Set([
  "paragraph",
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "toggleListItem",
]);

const clip = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, CELL_MAX);

function cellText(cell: unknown): string {
  if (Array.isArray(cell)) return clip(inlineToPlain(cell));
  if (cell && typeof cell === "object" && "content" in cell)
    return clip(inlineToPlain((cell as { content: unknown }).content));
  return "";
}

const NUMBERISH = /^[-+]?[$£€]?\d[\d,.\s]*%?$/;

/**
 * Whether a table without a header row still starts with one: two or more columns, every
 * cell filled in, all different, none of them a number, and something below in each column.
 */
export function looksLikeHeader(grid: string[][], width: number): boolean {
  const [first, ...rest] = grid;
  // One column of words reads as a list either way: keep every line.
  if (!first || !rest.length || width < 2) return false;
  const names = Array.from({ length: width }, (_, i) => first[i] ?? "");
  if (names.some((name) => !name || NUMBERISH.test(name) || name.length > 60)) return false;
  if (new Set(names.map((name) => name.toLowerCase())).size !== names.length) return false;
  return names.every((_, i) => rest.some((row) => (row[i] ?? "") !== ""));
}

/** A simple table's rows as a database: its header row (or a first row that reads as one) names the columns. */
export function tableDraft(block: any, title = ""): DatabaseDraft | null {
  if (block?.type !== "table") return null;
  const source = block.content?.rows;
  if (!Array.isArray(source) || !source.length) return null;
  const grid: string[][] = source.map((row: any) =>
    Array.isArray(row?.cells) ? row.cells.map(cellText) : [],
  );
  let width = Math.max(0, ...grid.map((row) => row.length));
  // Columns that are empty all the way down add nothing.
  while (width > 1 && grid.every((row) => !(row[width - 1] ?? ""))) width--;
  if (!width || width > DRAFT_MAX_COLUMNS) return null;
  const header = (block.content?.headerRows ?? 0) > 0 || looksLikeHeader(grid, width);
  const names = header ? grid[0]! : [];
  const rows = (header ? grid.slice(1) : grid)
    .map((row) => Array.from({ length: width }, (_, i) => row[i] ?? ""))
    .filter((row) => row.some((cell) => cell !== ""));
  if (rows.length > DRAFT_MAX_ROWS) return null;
  const used = new Set<string>();
  const columns = Array.from({ length: width }, (_, i) => {
    let name = (names[i] ?? "").slice(0, 120) || (i === 0 ? "Name" : `Column ${i + 1}`);
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${names[i] || "Column"} ${n}`;
    used.add(name.toLowerCase());
    return { name };
  });
  return { title: clip(title).slice(0, 200), columns, rows };
}

/**
 * Two or more lines (paragraphs, bullets, numbers, to-dos, toggles) as a database: one row per
 * line, and a Done checkbox when any of them is a to-do. Lines with nested blocks are left
 * alone, since a row has nowhere to keep them.
 */
export function linesDraft(blocks: any[], title = ""): DatabaseDraft | null {
  if (blocks.length < 2 || blocks.length > DRAFT_MAX_ROWS) return null;
  if (blocks.some((b) => !LINE_TYPES.has(b?.type) || (b.children?.length ?? 0) > 0)) return null;
  const todos = blocks.some((b) => b.type === "checkListItem");
  const rows = blocks
    .map((b) => {
      const name = clip(inlineToPlain(b.content));
      if (!name) return null;
      return todos
        ? [name, b.type === "checkListItem" && b.props?.checked ? "true" : "false"]
        : [name];
    })
    .filter((row): row is string[] => !!row);
  if (rows.length < 2) return null;
  return {
    title: clip(title).slice(0, 200),
    columns: todos ? [{ name: "Name" }, { name: "Done", type: "checkbox" }] : [{ name: "Name" }],
    rows,
  };
}

/** The draft for whatever is selected: one simple table, or a run of lines. */
export function databaseDraft(blocks: any[], title = ""): DatabaseDraft | null {
  if (blocks.length === 1 && blocks[0]?.type === "table") return tableDraft(blocks[0], title);
  return linesDraft(blocks, title);
}

/** A heading right above the blocks usually names what they list: it becomes the database's title. */
export function titleAbove(previous: any): string {
  return previous?.type === "heading" ? clip(inlineToPlain(previous.content)) : "";
}
