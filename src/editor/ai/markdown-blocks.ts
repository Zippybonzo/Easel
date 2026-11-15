/**
 * Model output (Markdown) → Easel's own blocks, ready for `insertBlocks` / `replaceBlocks`.
 * Pure and synchronous, so a result can be placed in the same transaction that removes what it
 * replaces, and tested without an editor.
 *
 * Every construct becomes the block a person would have made by hand: headings, bulleted,
 * numbered and to-do lists (nested by indentation), quotes, callouts (`> 💡 …` or GitHub's
 * `> [!NOTE]`), code with its language, tables, dividers and equations. Inline: bold, italic,
 * strikethrough, code and links. Images become links: a model's picture URL is a guess.
 */

export type Styles = Partial<Record<"bold" | "italic" | "strike" | "code" | "underline", true>>;
export type TextRun = { type: "text"; text: string; styles: Styles };
export type LinkRun = { type: "link"; href: string; content: TextRun[] };
export type InlineRun = TextRun | LinkRun;

export type PartialBlock = {
  type: string;
  props?: Record<string, unknown>;
  content?:
    | InlineRun[]
    | { type: "tableContent"; headerRows?: number; rows: { cells: InlineRun[][] }[] };
  children?: PartialBlock[];
};

// ---------------------------------------------------------------------------------------------
// Inline

const safeHref = (raw: string): string | null => {
  const value = raw.trim().replace(/^<|>$/g, "");
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  if (/^mailto:[^\s]+$/i.test(value)) return value;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
};

const INLINE =
  /\\([\\`*_{}[\]()#+\-.!~|>])|(`+)([^`]|[^`][\s\S]*?[^`])\2(?!`)|\*\*\*(?=\S)([\s\S]+?)(?<=\S)\*\*\*|\*\*(?=\S)([\s\S]+?)(?<=\S)\*\*|(?<![\w])__(?=\S)([\s\S]+?)(?<=\S)__(?![\w])|~~(?=\S)([\s\S]+?)(?<=\S)~~|\*(?=\S)([^*\n]+?)(?<=\S)\*|(?<![\w])_(?=\S)([^_\n]+?)(?<=\S)_(?![\w])|!?\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|<(https?:\/\/[^\s>]+)>|(https?:\/\/[^\s<>)\]]+[^\s<>)\].,;:!?'"])/g;

function pushText(out: InlineRun[], text: string, styles: Styles) {
  if (!text) return;
  const last = out[out.length - 1];
  if (last?.type === "text" && sameStyles(last.styles, styles)) last.text += text;
  else out.push({ type: "text", text, styles: { ...styles } });
}

const sameStyles = (a: Styles, b: Styles) => {
  const keys = Object.keys(a) as (keyof Styles)[];
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
};

function pushRuns(out: InlineRun[], runs: InlineRun[]) {
  for (const run of runs) {
    if (run.type === "text") pushText(out, run.text, run.styles);
    else {
      const last = out[out.length - 1];
      if (last?.type === "link" && last.href === run.href) last.content.push(...run.content);
      else out.push(run);
    }
  }
}

export function parseInline(text: string, styles: Styles = {}): InlineRun[] {
  const out: InlineRun[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    const index = match.index ?? 0;
    pushText(out, text.slice(last, index), styles);
    last = index + match[0].length;
    if (match[1] !== undefined) pushText(out, match[1], styles);
    else if (match[2] !== undefined) pushText(out, match[3] ?? "", { ...styles, code: true });
    else if (match[4] !== undefined)
      pushRuns(out, parseInline(match[4], { ...styles, bold: true, italic: true }));
    else if (match[5] !== undefined || match[6] !== undefined)
      pushRuns(out, parseInline(match[5] ?? match[6] ?? "", { ...styles, bold: true }));
    else if (match[7] !== undefined)
      pushRuns(out, parseInline(match[7], { ...styles, strike: true }));
    else if (match[8] !== undefined || match[9] !== undefined)
      pushRuns(out, parseInline(match[8] ?? match[9] ?? "", { ...styles, italic: true }));
    else if (match[10] !== undefined) {
      const href = safeHref(match[11] ?? "");
      const label = match[10] || match[11] || "";
      if (!href) pushText(out, label, styles);
      else
        pushRuns(out, [
          {
            type: "link",
            href,
            content: parseInline(label, styles).filter((r): r is TextRun => r.type === "text"),
          },
        ]);
    } else {
      const raw = match[12] ?? match[13] ?? "";
      const href = safeHref(raw);
      if (href)
        pushRuns(out, [{ type: "link", href, content: [{ type: "text", text: raw, styles }] }]);
      else pushText(out, raw, styles);
    }
  }
  pushText(out, text.slice(last), styles);
  return out;
}

/** Inline content back to plain text, for comparisons. */
export const runsToText = (runs: InlineRun[] | undefined): string =>
  (runs ?? []).map((r) => (r.type === "text" ? r.text : runsToText(r.content))).join("");

// ---------------------------------------------------------------------------------------------
// Blocks

const FENCE = /^(\s*)(```+|~~~+)\s*([\w+#.-]*)\s*$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const LIST = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const TABLE_DIVIDER = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;
const TASK = /^\[( |x|X)\]\s+(.*)$/;
const CALLOUT_KINDS: Record<string, string> = {
  NOTE: "ℹ️",
  TIP: "💡",
  IMPORTANT: "❗",
  WARNING: "⚠️",
  CAUTION: "🛑",
};
const LEADING_EMOJI = /^(\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*)\s+/u;

const cells = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, "|"));

const indentOf = (line: string) => {
  const lead = /^\s*/.exec(line)?.[0] ?? "";
  return lead.replace(/\t/g, "    ").length;
};

const LANGUAGE_ALIASES: Record<string, string> = {
  js: "javascript",
  ts: "typescript",
  py: "python",
  sh: "bash",
  shell: "bash",
  yml: "yaml",
  md: "markdown",
  rb: "ruby",
  "c++": "cpp",
  "c#": "csharp",
};

const inlineBlock = (type: string, text: string, props: Record<string, unknown> = {}) => ({
  type,
  props,
  content: parseInline(text),
  children: [] as PartialBlock[],
});

export function markdownToBlocks(markdown: string): PartialBlock[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  return parseLines(lines);
}

function parseLines(lines: string[]): PartialBlock[] {
  const blocks: PartialBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] as string;
    if (!line.trim()) {
      i++;
      continue;
    }

    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[2] as string;
      const lead = (fence[1] as string).length;
      const body: string[] = [];
      i++;
      while (i < lines.length && !(lines[i] as string).trim().startsWith(marker)) {
        const current = lines[i] as string;
        body.push(current.slice(Math.min(lead, indentOf(current))));
        i++;
      }
      i++;
      const raw = (fence[3] ?? "").toLowerCase();
      const language = LANGUAGE_ALIASES[raw] ?? (raw || "text");
      blocks.push({
        type: "codeBlock",
        props: { language },
        content: body.length ? [{ type: "text", text: body.join("\n"), styles: {} }] : [],
        children: [],
      });
      continue;
    }

    if (/^\s*\$\$/.test(line)) {
      const one = /^\s*\$\$(.+)\$\$\s*$/.exec(line);
      const latex: string[] = [];
      if (one) {
        latex.push((one[1] as string).trim());
        i++;
      } else {
        const first = line.trim().slice(2);
        if (first) latex.push(first);
        i++;
        while (i < lines.length && !(lines[i] as string).trim().endsWith("$$")) {
          latex.push(lines[i] as string);
          i++;
        }
        const closing = (lines[i] ?? "").trim().replace(/\$\$$/, "");
        if (closing) latex.push(closing);
        i++;
      }
      blocks.push({ type: "equation", props: { latex: latex.join("\n").trim() }, children: [] });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      const level = Math.min(4, (heading[1] as string).length);
      blocks.push(inlineBlock("heading", heading[2] ?? "", { level }));
      i++;
      continue;
    }

    if (RULE.test(line)) {
      blocks.push({ type: "divider", props: {}, children: [] });
      i++;
      continue;
    }

    if (line.trimStart().startsWith(">")) {
      const body: string[] = [];
      while (i < lines.length && (lines[i] as string).trimStart().startsWith(">")) {
        body.push((lines[i] as string).trimStart().replace(/^>\s?/, ""));
        i++;
      }
      blocks.push(...quoteBlocks(body));
      continue;
    }

    if (line.includes("|") && i + 1 < lines.length && TABLE_DIVIDER.test(lines[i + 1] as string)) {
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (
        i < lines.length &&
        (lines[i] as string).includes("|") &&
        (lines[i] as string).trim()
      ) {
        rows.push(cells(lines[i] as string));
        i++;
      }
      // The widest row sets the width, so a row longer than the header loses nothing.
      const width = Math.max(head.length, ...rows.map((row) => row.length));
      blocks.push({
        type: "table",
        props: {},
        content: {
          type: "tableContent",
          headerRows: 1,
          rows: [head, ...rows].map((row) => ({
            cells: Array.from({ length: width }, (_, c) => parseInline(row[c] ?? "")),
          })),
        },
        children: [],
      });
      continue;
    }

    if (LIST.test(line)) {
      const [items, next] = parseList(lines, i);
      blocks.push(...items);
      i = next;
      continue;
    }

    const image = /^\s*!\[([^\]]*)\]\(([^)\s]+)[^)]*\)\s*$/.exec(line);
    if (image) {
      const href = safeHref(image[2] ?? "");
      const label = image[1] || "Image";
      blocks.push({
        type: "paragraph",
        props: {},
        content: href
          ? [{ type: "link", href, content: [{ type: "text", text: label, styles: {} }] }]
          : parseInline(label),
        children: [],
      });
      i++;
      continue;
    }

    // A paragraph: lines until a blank line or another construct. A model's single line
    // breaks inside a paragraph are kept as line breaks, the way they were written.
    const para: string[] = [];
    while (i < lines.length) {
      const current = lines[i] as string;
      if (!current.trim() || FENCE.test(current) || HEADING.test(current) || RULE.test(current))
        break;
      if (current.trimStart().startsWith(">") || LIST.test(current)) break;
      if (/^\s*\$\$/.test(current)) break;
      if (
        current.includes("|") &&
        i + 1 < lines.length &&
        TABLE_DIVIDER.test(lines[i + 1] as string)
      )
        break;
      para.push(current.trim());
      i++;
    }
    blocks.push(inlineBlock("paragraph", para.join("\n")));
  }
  return blocks;
}

function quoteBlocks(body: string[]): PartialBlock[] {
  const first = (body[0] ?? "").trim();
  const alert = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i.exec(first);
  if (alert) {
    const rest = [alert[2] ?? "", ...body.slice(1)].map((l) => l.trim()).filter(Boolean);
    return [
      inlineBlock("callout", rest.join("\n"), {
        icon: CALLOUT_KINDS[(alert[1] as string).toUpperCase()] ?? "💡",
        color: (alert[1] as string).toUpperCase() === "WARNING" ? "yellow" : "gray",
      }),
    ];
  }
  const emoji = LEADING_EMOJI.exec(first);
  if (emoji) {
    const text = [first.slice(emoji[0].length), ...body.slice(1).map((l) => l.trim())]
      .filter(Boolean)
      .join("\n");
    return [inlineBlock("callout", text, { icon: emoji[1], color: "gray" })];
  }
  // Paragraphs inside one quote stay one quote each; a list inside a quote keeps its items.
  const inner = parseLines(body);
  const out: PartialBlock[] = [];
  for (const block of inner) {
    if (block.type === "paragraph" || block.type === "heading")
      out.push({ ...block, type: "quote", props: {} });
    else out.push(block);
  }
  return out;
}

function parseList(lines: string[], start: number): [PartialBlock[], number] {
  const items: PartialBlock[] = [];
  let i = start;
  const base = indentOf(lines[i] as string);
  while (i < lines.length) {
    const current = lines[i] as string;
    if (!current.trim()) {
      // A blank line between items of the same list does not end it.
      const after = lines[i + 1];
      if (after !== undefined && LIST.test(after) && indentOf(after) >= base) {
        i++;
        continue;
      }
      break;
    }
    const match = LIST.exec(current);
    if (!match || indentOf(current) < base) break;
    if (indentOf(current) > base) break;
    const ordered = /\d/.test(match[2] as string);
    let text = match[3] ?? "";
    let type = ordered ? "numberedListItem" : "bulletListItem";
    const props: Record<string, unknown> = {};
    const task = TASK.exec(text);
    if (task) {
      type = "checkListItem";
      props.checked = task[1] !== " ";
      text = task[2] ?? "";
    } else if (ordered && !items.length) {
      const startAt = Number.parseInt(match[2] as string, 10);
      if (Number.isFinite(startAt) && startAt > 1) props.start = startAt;
    }
    i++;
    // Lines indented deeper than this item belong to it: wrapped text first, then children.
    const nested: string[] = [];
    while (i < lines.length) {
      const next = lines[i] as string;
      if (!next.trim()) {
        const after = lines[i + 1];
        if (after?.trim() && indentOf(after) > base) {
          nested.push("");
          i++;
          continue;
        }
        break;
      }
      if (indentOf(next) <= base) break;
      nested.push(next);
      i++;
    }
    while (nested.length && nested[0]?.trim() && !LIST.test(nested[0]) && !FENCE.test(nested[0]))
      text += `\n${(nested.shift() as string).trim()}`;
    const childIndent = nested.find((l) => l.trim());
    const dedent = childIndent ? indentOf(childIndent) : 0;
    const children = nested.length
      ? parseLines(nested.map((l) => l.slice(Math.min(dedent, indentOf(l)))))
      : [];
    items.push({ type, props, content: parseInline(text), children });
  }
  return [items, i];
}

/** Whether a result is one plain paragraph: it can replace text inside a block. */
export function isSingleParagraph(blocks: PartialBlock[]): boolean {
  return blocks.length === 1 && blocks[0]?.type === "paragraph" && !blocks[0].children?.length;
}
