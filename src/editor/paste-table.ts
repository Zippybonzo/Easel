import { parseDelimited } from "@/bases/csv";
import { DRAFT_MAX_COLUMNS, DRAFT_MAX_ROWS, looksLikeHeader } from "./to-database";

/**
 * Spreadsheet ranges, TSV and CSV pasted (or a .csv dropped) onto an empty page: read as a grid,
 * shown as a table, and offered as a database (the likely wish) with Enter. See
 * `PasteTableMenu` and the paste handler in ./editor.tsx.
 */

/** The longest cell a CSV line can have and still read as data rather than prose. */
const CSV_CELL_MAX = 80;

export type PastedGrid = {
  rows: string[][];
  /** The first row names the columns. */
  header: boolean;
  /** "tab" for a spreadsheet range or TSV, "comma" for CSV, "file" for a dropped file. */
  source: "tab" | "comma" | "file";
};

/** Rows padded to one width, with columns empty all the way down dropped from the right. */
function squareUp(rows: string[][]): string[][] {
  let width = Math.max(0, ...rows.map((r) => r.length));
  while (width > 1 && rows.every((r) => !(r[width - 1] ?? "").trim())) width--;
  return rows
    .map((r) => Array.from({ length: width }, (_, i) => (r[i] ?? "").trim()))
    .filter((r) => r.some((cell) => cell !== ""));
}

/** Small enough to become a database in one go (the server's limits for a table draft). */
const fits = (rows: string[][], header: boolean) =>
  rows.length - (header ? 1 : 0) <= DRAFT_MAX_ROWS && (rows[0]?.length ?? 0) <= DRAFT_MAX_COLUMNS;

/**
 * Pasted plain text as a grid, or null when it is not one. Tabs (what every spreadsheet puts on
 * the clipboard) are trusted from two rows of two columns. Commas are everywhere in prose, so a
 * CSV needs three rows that all split into the same number of short cells.
 */
export function gridFromText(text: string | null | undefined): PastedGrid | null {
  if (!text) return null;
  const src = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  if (!src.includes("\n")) return null;
  const tabbed = src.includes("\t");
  if (!tabbed && !src.includes(",")) return null;
  let raw: string[][];
  try {
    raw = parseDelimited(src, tabbed ? "\t" : ",");
  } catch {
    return null;
  }
  if (raw.length < 2) return null;
  if (!tabbed) {
    const width = raw[0]!.length;
    if (raw.length < 3 || width < 2) return null;
    if (raw.some((row) => row.length !== width)) return null;
    if (raw.some((row) => row.some((cell) => cell.trim().length > CSV_CELL_MAX))) return null;
  } else {
    // A spreadsheet range is rectangular; text that merely has a tab in it is not.
    const width = Math.max(...raw.map((r) => r.length));
    if (width < 2) return null;
    const full = raw.filter((r) => r.length === width).length;
    if (full / raw.length < 0.8) return null;
  }
  const rows = squareUp(raw);
  if (rows.length < 2 || (rows[0]?.length ?? 0) < 2) return null;
  const header = looksLikeHeader(rows, rows[0]!.length);
  if (!fits(rows, header)) return null;
  return { rows, header, source: tabbed ? "tab" : "comma" };
}

/** A dropped file's text as a grid: any delimiter the file uses, one row is enough to be data. */
export function gridFromFile(text: string): PastedGrid | null {
  let raw: string[][];
  try {
    raw = parseDelimited(text);
  } catch {
    return null;
  }
  const rows = squareUp(raw);
  if (rows.length < 2 || (rows[0]?.length ?? 0) < 1) return null;
  const header = looksLikeHeader(rows, rows[0]!.length) || rows[0]!.length === 1;
  if (!fits(rows, header)) return null;
  return { rows, header, source: "file" };
}

/** The table block a grid is shown as until the person picks. */
export function tableBlockOf(grid: PastedGrid) {
  return {
    type: "table",
    content: {
      type: "tableContent",
      ...(grid.header ? { headerRows: 1 } : {}),
      rows: grid.rows.map((cells) => ({ cells })),
    },
  };
}

/** "Keep as text": the grid back as one paragraph per line, the cells as they were pasted. */
export function textBlocksOf(grid: PastedGrid) {
  const sep = grid.source === "comma" ? ", " : "\t";
  return grid.rows.map((cells) => ({
    type: "paragraph",
    content: [{ type: "text", text: cells.join(sep), styles: {} }],
  }));
}

/** Whether a document is still empty: nothing but blank paragraphs. */
export function isBlankEditorDocument(blocks: readonly any[]): boolean {
  return blocks.every(
    (b) =>
      b?.type === "paragraph" &&
      (!Array.isArray(b.content) ||
        b.content.every((n: any) => n?.type === "text" && !String(n.text ?? "").trim())) &&
      !(b.children?.length ?? 0),
  );
}

/** "12 rows · 4 columns" under the offer, so the person sees what they would get. */
export function gridSummary(grid: PastedGrid): string {
  const rows = grid.rows.length - (grid.header ? 1 : 0);
  const columns = grid.rows[0]?.length ?? 0;
  return `${rows} ${rows === 1 ? "row" : "rows"} · ${columns} ${columns === 1 ? "column" : "columns"}`;
}
