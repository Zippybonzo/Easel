import { httpUrl } from "@/lib/urls";

/**
 * Plain text pasted from a PDF, a terminal or a text file arrives as lines. Like Notion, each
 * line becomes its own block (bullets, numbers and boxes turn into lists and to-dos) instead
 * of one run-on paragraph. Pure text logic only: the page view imports it for title pastes,
 * so it stays free of the editor's dependencies.
 */

export type LineType = "paragraph" | "bulletListItem" | "numberedListItem" | "checkListItem";

export type LineBlock = {
  type: LineType;
  text: string;
  /** The line carried its own marker (a bullet, a number or a box). */
  marked: boolean;
  checked?: boolean;
  /** A numbered list that starts at another number ("3." first) keeps it. */
  start?: number;
  /** How far in the line sat (tabs, or a list indented under its parent): 0 is top level. */
  depth?: number;
};

const LIST_TYPES = new Set<string>(["bulletListItem", "numberedListItem", "checkListItem"]);

// A box, optionally after a bullet ("- [x] Ship it"). Emoji boxes may carry a variation selector.
const CHECKED = /^(?:[-*•]\s+)?(?:\[[xX]\]|[☑✓✔✅]\uFE0F?)\s*/u;
const UNCHECKED = /^(?:[-*•]\s+)?(?:\[ ?\]|[☐□❏❑❒])\s*/u;
const NUMBERED = /^(\d{1,3})[.)](?:\s+|$)/;
// Glyph bullets may touch their text ("•Item", as PDFs often copy); ASCII ones need a space.
const BULLET = /^(?:[•◦▪▫‣⁃●○■▸►]\s*|[-–*](?:\s+|$))/u;

const END_PUNCTUATION = /[.!?:;…]["'”’»)\]]*$/u;
const STARTS_LOWER = /^\p{Ll}/u;
// Aligned columns (`ls -l`, tables) are laid out, not wrapped.
const COLUMNS = /\S {2,}\S|\t/;
const WRAP_MIN = 40;
const WRAP_RATIO = 0.6;

type Marker = { type: Exclude<LineType, "paragraph">; checked?: boolean; number?: number };

function parseLine(line: string): { marker: Marker | null; text: string } {
  const rest = (match: RegExpExecArray) => line.slice(match[0].length).trim();
  let match = CHECKED.exec(line);
  if (match) return { marker: { type: "checkListItem", checked: true }, text: rest(match) };
  match = UNCHECKED.exec(line);
  if (match) return { marker: { type: "checkListItem", checked: false }, text: rest(match) };
  match = NUMBERED.exec(line);
  if (match)
    return { marker: { type: "numberedListItem", number: Number(match[1]) }, text: rest(match) };
  match = BULLET.exec(line);
  if (match) return { marker: { type: "bulletListItem" }, text: rest(match) };
  return { marker: null, text: line };
}

const indentOf = (line: string) => line.length - line.trimStart().length;
// A tab counts as four spaces, so "\t- b" sits under "    - a".
const indentWidth = (line: string) => {
  let width = 0;
  for (const char of line) {
    if (char === "\t") width += 4;
    else if (/\s/u.test(char)) width += 1;
    else break;
  }
  return width;
};
const TABBED = /^ *\t/;
const MAX_DEPTH = 6;

function joinText(previous: string, next: string): string {
  if (previous.endsWith("\u00ad")) return previous.slice(0, -1) + next;
  // "well-" + "known": the hyphen stays and no space goes in.
  if (/\p{L}-$/u.test(previous)) return previous + next;
  return `${previous} ${next}`;
}

/**
 * Splits pasted plain text into blocks, one per line. `currentType` is the type of the block
 * the caret is in: inside a list, unmarked lines continue that list. A line that carries on
 * the sentence above it (no end punctuation above, lower-case start, and the line above
 * looks wrapped: long, near the widest line, not laid out in columns or indented code) is
 * joined onto it, so hard-wrapped prose stays one paragraph.
 */
export function plainLinesToBlocks(text: string, currentType = "paragraph"): LineBlock[] {
  const lines = text
    .replace(/\r\n?|[\u2028\u2029\f\v]/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+$/u, ""));
  let width = 0;
  for (const line of lines) width = Math.max(width, line.trim().length);
  const inList = LIST_TYPES.has(currentType);
  const continuing = (inList ? currentType : "paragraph") as LineType;
  const parsed = lines.map((raw) => ({ raw, line: raw.trim(), ...parseLine(raw.trim()) }));
  // Lines pasted into a list with no markers of their own are its items, never prose.
  const mayJoin = !inList || parsed.some((entry) => entry.line && entry.marker);

  // Indentation as nesting: a tab-indented line goes under the line above it, and so does a
  // list item indented under another list item. The stack holds the open indents.
  const open: { width: number; marked: boolean }[] = [];
  const depthFor = (raw: string, marked: boolean): number => {
    const width = indentWidth(raw);
    while (open.length && open[open.length - 1]!.width > width) open.pop();
    const top = open[open.length - 1];
    if (top && top.width === width) {
      top.marked = marked;
      return open.length - 1;
    }
    const tabbed = TABBED.test(raw);
    if (!top || !(tabbed || (marked && top.marked)) || open.length > MAX_DEPTH) {
      open.length = 0;
      open.push({ width, marked });
      return 0;
    }
    open.push({ width, marked });
    return open.length - 1;
  };

  const out: LineBlock[] = [];
  const push = (marker: Marker | null, body: string, raw = "") => {
    const depth = depthFor(raw, !!marker);
    if (!marker) {
      out.push({
        type: continuing,
        text: body,
        marked: false,
        ...(continuing === "checkListItem" ? { checked: false } : {}),
        ...(depth ? { depth } : {}),
      });
      return;
    }
    const block: LineBlock = { type: marker.type, text: body, marked: true };
    if (depth) block.depth = depth;
    if (marker.type === "checkListItem") block.checked = !!marker.checked;
    if (marker.type === "numberedListItem" && marker.number !== undefined && marker.number !== 1) {
      const previous = out[out.length - 1];
      const startsRun = previous
        ? previous.type !== "numberedListItem"
        : continuing !== "numberedListItem";
      if (startsRun) block.start = marker.number;
    }
    out.push(block);
  };

  let previous: { line: string; raw: string; marked: boolean } | null = null;
  let pending: Marker | null = null;
  let pendingRaw = "";
  for (const entry of parsed) {
    if (!entry.line) {
      if (pending) push(pending, "", pendingRaw);
      pending = null;
      previous = null;
      continue;
    }
    let { marker } = entry;
    // A marker on a line of its own ("•" then the item, as some PDFs copy) labels the next line.
    if (marker && !entry.text) {
      if (pending) push(pending, "", pendingRaw);
      pending = marker;
      pendingRaw = entry.raw;
      previous = null;
      continue;
    }
    let raw = entry.raw;
    if (pending) {
      if (!marker) {
        marker = pending;
        raw = pendingRaw;
      } else push(pending, "", pendingRaw);
      pending = null;
    }
    const last = out[out.length - 1];
    if (
      !marker &&
      last &&
      previous &&
      mayJoin &&
      !END_PUNCTUATION.test(previous.line) &&
      STARTS_LOWER.test(entry.line) &&
      previous.line.length >= WRAP_MIN &&
      previous.line.length >= width * WRAP_RATIO &&
      !COLUMNS.test(previous.line) &&
      !COLUMNS.test(entry.line) &&
      (previous.marked || indentOf(entry.raw) <= indentOf(previous.raw))
    ) {
      last.text = joinText(last.text, entry.line);
      previous = { line: entry.line, raw: entry.raw, marked: previous.marked };
      continue;
    }
    push(marker, marker ? entry.text : entry.line, raw);
    previous = { line: entry.line, raw: entry.raw, marked: !!marker };
  }
  if (pending) push(pending, "", pendingRaw);
  return out;
}

const CODE_SIGNAL =
  /[{};]\s*$|^\s*(?:def|function|class|if|else|for|while|return|import|const|let|var)\b.*[:({=]\s*$|\)\s*=>/;

/**
 * Indented code (a function body, a config block) pasted as plain text: lines that sit
 * indented under another and no list markers, with at least one line that ends like code.
 * Splitting that into trimmed paragraphs would lose the indentation and blank lines.
 */
export function looksLikeIndentedCode(text: string): boolean {
  const lines = text
    .replace(/\r\n?|[\u2028\u2029]/g, "\n")
    .split("\n")
    .filter((line) => line.trim());
  if (lines.length < 2) return false;
  if (lines.some((line) => parseLine(line.trim()).marker)) return false;
  return (
    lines.slice(1).some((line) => /^(?: {2,}|\t)\S/.test(line)) &&
    lines.some((line) => CODE_SIGNAL.test(line))
  );
}

const MARKDOWN = [
  /^ {0,3}(?:```|~~~)/m, // fenced code
  /^ {0,3}#{1,6}[ \t]+\S/m, // ATX heading
  /^ {0,3}\|.*\|[ \t]*$/m, // table row
  /^ {0,3}(?:[-*_][ \t]*){3,}$/m, // thematic break
  /^ {0,3}=+[ \t]*$/m, // setext heading underline
  /\[[^\]\n]+\]\([^)\s]+\)/, // [link](url) and images
  /\*\*\S(?:[^*\n]*\S)?\*\*/, // **bold**
  /(?:^|[^`\w])`[^`\n]+`(?!\w)/m, // `code`
];

// A lone "> next build" line in terminal output is a prompt, not a quote: only text where
// every line is quoted ("> a", "> b") counts as a block quote.
function isBlockQuote(text: string): boolean {
  const lines = text.split(/\r\n?|[\n\u2028\u2029]/).filter((line) => line.trim());
  return lines.length > 0 && lines.every((line) => /^ {0,3}>(?:[ \t]|$)/.test(line));
}

/** Text that reads as Markdown keeps going to BlockNote's own Markdown paste. */
export function looksLikeMarkdown(text: string): boolean {
  return MARKDOWN.some((pattern) => pattern.test(text)) || isBlockQuote(text);
}

const RICH_TYPES = new Set([
  "text/html",
  "blocknote/html",
  "text/markdown",
  "vscode-editor-data",
  "Files",
]);

type ClipboardLike = {
  types: ArrayLike<string> | Iterable<string>;
  getData(format: string): string;
  files?: { length: number } | null;
};

/**
 * The text of a paste that should become blocks line by line: plain text only (nothing
 * richer the editor would rather use), at least one line break, and not Markdown.
 */
export function plainPasteText(data: ClipboardLike | null | undefined): string | null {
  if (!data) return null;
  if (data.files?.length) return null;
  for (const type of Array.from(data.types as ArrayLike<string>))
    if (RICH_TYPES.has(type)) return null;
  const text = data.getData("text/plain");
  if (!text || !/[\r\n\u2028\u2029]/.test(text) || !text.trim()) return null;
  return looksLikeMarkdown(text) ? null : text;
}

/**
 * A multi-line paste into the page title: the first line with text becomes the title (without
 * a bullet, box or Markdown heading marker) and the rest goes into the body. Null for a
 * single line, which pastes as usual.
 */
export function splitTitlePaste(text: string): { title: string; body: string } | null {
  const lines = text.replace(/\r\n?|[\u2028\u2029]/g, "\n").split("\n");
  if (lines.length < 2) return null;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!.trim().replace(/^#{1,6}\s+/, "");
    const { marker, text: rest } = parseLine(line);
    const title = marker && marker.type !== "numberedListItem" ? rest : line;
    if (!title) continue;
    const body = lines.slice(index + 1).join("\n");
    return { title, body: body.trim() ? body : "" };
  }
  return null;
}

/** Pasted lines as one line of text, for a field that has no room for more. */
export function oneLine(text: string): string {
  return text
    .split(/\r\n?|[\n\u2028\u2029]/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ");
}

const URL_IN_TEXT = /\bhttps?:\/\/[^\s<>"'`]+/gi;

const count = (text: string, char: string) => text.split(char).length - 1;

function trimUrl(raw: string): string {
  let url = raw;
  for (;;) {
    const last = url[url.length - 1];
    if (last && ".,;:!?'\"".includes(last)) url = url.slice(0, -1);
    else if (last === ")" && count(url, ")") > count(url, "(")) url = url.slice(0, -1);
    else if (last === "]" && count(url, "]") > count(url, "[")) url = url.slice(0, -1);
    else return url;
  }
}

export type TextSegment = { text: string; href?: string };

/** Splits a line into text and the web addresses in it, so pasted links stay clickable. */
export function linkSegments(text: string): TextSegment[] {
  const out: TextSegment[] = [];
  let index = 0;
  for (const match of text.matchAll(URL_IN_TEXT)) {
    const raw = trimUrl(match[0]);
    const href = httpUrl(raw);
    if (!href || match.index === undefined) continue;
    if (match.index > index) out.push({ text: text.slice(index, match.index) });
    out.push({ text: raw, href });
    index = match.index + raw.length;
  }
  if (index < text.length) out.push({ text: text.slice(index) });
  return out;
}

/** A line as a BlockNote partial block. */
export function lineToPartialBlock(block: LineBlock) {
  const props: Record<string, unknown> = {};
  if (block.type === "checkListItem") props.checked = !!block.checked;
  if (block.type === "numberedListItem" && block.start !== undefined) props.start = block.start;
  return {
    type: block.type,
    props,
    content: linkSegments(block.text).map((segment) =>
      segment.href
        ? {
            type: "link" as const,
            href: segment.href,
            content: [{ type: "text" as const, text: segment.text, styles: {} }],
          }
        : { type: "text" as const, text: segment.text, styles: {} },
    ),
  };
}
