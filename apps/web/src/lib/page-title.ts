import { mentionText } from "./block-schema";

/**
 * The one place that decides what a page is called on screen.
 *
 * A page's stored title is what the person typed, and it stays empty until they type one. Where
 * pages are listed, an untitled page with something in it shows its first line instead, muted so
 * it reads as "not a real title"; only a page with nothing to show at all says "Untitled". Every
 * surface (sidebar, breadcrumbs, tab title, Home, mentions, Trash...) goes through `pageTitle`,
 * or the `<PageTitle>` component built on it, so they always agree.
 *
 * Kept free of path aliases: the page Durable Object imports `firstLineOf` too.
 */

export const UNTITLED = "Untitled";

/** How much of the first line is stored (`pages.first_line`). Display clips it further. */
export const FIRST_LINE_STORED = 160;

/** The default length a first line is clipped to where it stands in for a title. */
export const FIRST_LINE_SHOWN = 80;

type LooseBlock = {
  type?: string;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: unknown;
};

// Zero-width characters and other invisible marks never count as text.
const INVISIBLE = /[\u200b-\u200f\u2028\u2029\u2060\ufeff\u00ad]/g;

/** One line of plain text: no line breaks, runs of white space collapsed, invisible marks gone. */
export function cleanLine(text: string): string {
  return text.replace(INVISIBLE, "").replace(/\s+/g, " ").trim();
}

function inlineText(content: unknown): string {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(inlineText).join("");
  if (typeof content !== "object") return "";
  const node = content as { type?: string; text?: unknown; props?: any; content?: unknown };
  if (node.type === "text") return typeof node.text === "string" ? node.text : "";
  if (node.type === "link") return inlineText(node.content);
  if (node.type === "mention") return mentionText(node.props);
  if (node.type === "inlineEquation") return String(node.props?.latex ?? "");
  // Table content is walked row by row by the caller; anything else nested is read through.
  if (node.content) return inlineText(node.content);
  return "";
}

/** A table's first row with anything in it, its cells joined the way a reader would say them. */
function tableLine(content: unknown): string {
  const rows = (content as { rows?: unknown } | null)?.rows;
  if (!Array.isArray(rows)) return "";
  for (const row of rows) {
    const cells = (row as { cells?: unknown })?.cells;
    if (!Array.isArray(cells)) continue;
    const parts = cells
      .map((cell) =>
        cleanLine(
          inlineText(
            cell && typeof cell === "object" && "content" in (cell as object)
              ? (cell as { content: unknown }).content
              : cell,
          ),
        ),
      )
      .filter(Boolean);
    if (parts.length) return parts.join(" · ");
  }
  return "";
}

/** Words a block shows that are not inline text: a caption, a file's or a bookmark's name. */
function labelOf(block: LooseBlock): string {
  const props = block.props ?? {};
  for (const key of ["caption", "title", "name"] as const) {
    const value = props[key];
    if (typeof value === "string" && cleanLine(value)) return cleanLine(value);
  }
  return "";
}

/**
 * The first line a reader would see on the page: the first block, in document order, with any
 * words in it. Inline text only (marks, links and mentions read as their words, never markup),
 * then a table's first filled row, then a caption or file name. Empty when there is nothing.
 */
export function firstLineOf(blocks: unknown, limit = FIRST_LINE_STORED): string {
  let found = "";
  const walk = (list: unknown, depth: number): boolean => {
    if (!Array.isArray(list) || depth > 32) return false;
    for (const raw of list) {
      if (!raw || typeof raw !== "object") continue;
      const block = raw as LooseBlock;
      const content = block.content as { type?: string } | unknown[] | undefined;
      const text =
        content && !Array.isArray(content) && (content as { type?: string }).type === "tableContent"
          ? tableLine(content)
          : cleanLine(inlineText(content));
      const line = text || labelOf(block);
      if (line) {
        found = line;
        return true;
      }
      if (walk(block.children, depth + 1)) return true;
    }
    return false;
  };
  walk(blocks, 0);
  return clipLine(found, limit);
}

/**
 * Shortens a line to `max` characters at a word boundary, with an ellipsis. A single word longer
 * than that is cut where it must be.
 */
export function clipLine(text: string, max = FIRST_LINE_SHOWN): string {
  const line = cleanLine(text);
  if (line.length <= max) return line;
  const room = line.slice(0, Math.max(1, max - 1));
  // The room ends on a whole word when the next character is a space.
  const space = line[room.length] === " " ? room.length : room.lastIndexOf(" ");
  const cut = space >= max * 0.5 ? room.slice(0, space) : room;
  return `${cut.replace(/[\s,.;:!?·–—-]+$/u, "")}…`;
}

export type TitleDisplay = {
  /** What to show. */
  text: string;
  /** True when this is not a title the person typed: the first line, or "Untitled". */
  fallback: boolean;
  /** True when there was nothing at all to show, so `text` is "Untitled". */
  untitled: boolean;
};

/**
 * What to call a page: its title when it has one, else its first line (clipped), else "Untitled".
 * A title of only spaces counts as no title.
 */
export function pageTitle(
  title: string | null | undefined,
  firstLine?: string | null,
  max = FIRST_LINE_SHOWN,
): TitleDisplay {
  const typed = cleanLine(title ?? "");
  if (typed) return { text: title as string, fallback: false, untitled: false };
  const line = clipLine(firstLine ?? "", max);
  if (line) return { text: line, fallback: true, untitled: false };
  return { text: UNTITLED, fallback: true, untitled: true };
}

/** `pageTitle(...).text`, for plain-text places: the tab title, aria labels, tooltips. */
export const pageTitleText = (
  title: string | null | undefined,
  firstLine?: string | null,
  max?: number,
): string => pageTitle(title, firstLine, max).text;
