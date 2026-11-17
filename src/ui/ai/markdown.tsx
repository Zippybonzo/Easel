"use client";

import { cn } from "@/lib/cn";
import { Fragment, type ReactNode, memo, useMemo } from "react";

/**
 * Renders model output. Written for text that is still arriving: an unfinished code fence is a
 * code block, an unclosed `**` is just asterisks until it closes, and blocks that have not
 * changed keep their React identity so a long answer does not re-render from the top on every
 * token. Never uses innerHTML, so nothing a model writes can become markup.
 *
 * `[1]`-style markers become source chips when `onCite` is given.
 */

type Block =
  | { type: "p"; text: string }
  | { type: "h"; level: number; text: string }
  | { type: "code"; lang: string; text: string }
  | { type: "quote"; text: string }
  | { type: "hr" }
  | { type: "list"; ordered: boolean; start: number; items: ListItem[] }
  | { type: "table"; head: string[]; rows: string[][] };

type ListItem = { text: string; task: boolean | null; children: Block[] };

const FENCE = /^(\s*)(```+|~~~+)\s*([\w+#.-]*)\s*$/;
const HEADING = /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const BULLET = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TABLE_DIVIDER = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

const cells = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, "|"));

/**
 * A table starts at a line with pipes followed by a divider row with the same number of cells.
 * (Without the count check, "a | b" above a "---" rule would become a table.) A divider that is
 * still arriving, the last line so far, may be shorter.
 */
function isTableStart(lines: string[], i: number): boolean {
  const line = lines[i] as string;
  const divider = lines[i + 1];
  if (!line.includes("|") || divider === undefined || !TABLE_DIVIDER.test(divider)) return false;
  const want = cells(line).length;
  const have = cells(divider).length;
  return have === want || (i + 2 === lines.length && have < want);
}

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  return parseLines(lines);
}

function parseLines(lines: string[]): Block[] {
  const blocks: Block[] = [];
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
      const body: string[] = [];
      i++;
      // A closing fence is a line of nothing but the same fence character, at least as long as
      // the opening one: "```js" inside a block is code, not the end of it.
      const closes = (value: string) => {
        const t = value.trim();
        return t.length >= marker.length && t === (marker[0] as string).repeat(t.length);
      };
      while (i < lines.length && !closes(lines[i] as string)) {
        body.push((lines[i] as string).slice(Math.min((fence[1] as string).length, 99)));
        i++;
      }
      i++;
      blocks.push({ type: "code", lang: fence[3] ?? "", text: body.join("\n") });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ type: "h", level: (heading[1] as string).length, text: heading[2] ?? "" });
      i++;
      continue;
    }

    if (RULE.test(line)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    if (line.trimStart().startsWith(">")) {
      const body: string[] = [];
      while (i < lines.length && (lines[i] as string).trimStart().startsWith(">")) {
        body.push((lines[i] as string).trimStart().replace(/^>\s?/, ""));
        i++;
      }
      blocks.push({ type: "quote", text: body.join("\n") });
      continue;
    }

    if (isTableStart(lines, i)) {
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
      blocks.push({ type: "table", head, rows });
      continue;
    }

    const bullet = BULLET.exec(line);
    if (bullet) {
      const baseIndent = (bullet[1] as string).length;
      const ordered = /\d/.test(bullet[2] as string);
      const items: ListItem[] = [];
      const start = ordered ? Number.parseInt(bullet[2] as string, 10) || 1 : 1;
      while (i < lines.length) {
        const current = lines[i] as string;
        const match = BULLET.exec(current);
        if (!match || (match[1] as string).length !== baseIndent) break;
        if (/\d/.test(match[2] as string) !== ordered) break;
        let text = match[3] ?? "";
        let task: boolean | null = null;
        const box = /^\[( |x|X)\]\s+(.*)$/.exec(text);
        if (box) {
          task = box[1] !== " ";
          text = box[2] ?? "";
        }
        i++;
        // Everything indented deeper than this bullet belongs to it.
        const nested: string[] = [];
        while (i < lines.length) {
          const next = lines[i] as string;
          if (!next.trim()) {
            const after = lines[i + 1];
            if (after !== undefined && /^\s+/.test(after) && after.search(/\S/) > baseIndent) {
              nested.push("");
              i++;
              continue;
            }
            break;
          }
          if (next.search(/\S/) <= baseIndent) break;
          nested.push(next.slice(Math.min(baseIndent + 2, next.search(/\S/))));
          i++;
        }
        // A wrapped line with no marker of its own continues the item's text.
        while (nested.length && nested[0] && !BULLET.test(nested[0]) && !FENCE.test(nested[0]))
          text += ` ${(nested.shift() as string).trim()}`;
        items.push({ text, task, children: nested.length ? parseLines(nested) : [] });
        while (i < lines.length && !(lines[i] as string).trim()) {
          const after = lines[i + 1];
          const m = after !== undefined ? BULLET.exec(after) : null;
          if (m && (m[1] as string).length === baseIndent) i++;
          else break;
        }
      }
      blocks.push({ type: "list", ordered, start, items });
      continue;
    }

    const para: string[] = [];
    while (i < lines.length) {
      const current = lines[i] as string;
      if (!current.trim() || FENCE.test(current) || HEADING.test(current) || RULE.test(current))
        break;
      if (current.trimStart().startsWith(">") || BULLET.test(current)) break;
      if (para.length && isTableStart(lines, i)) break;
      para.push(current.trim());
      i++;
    }
    blocks.push({ type: "p", text: para.join("\n") });
  }
  return blocks;
}

export type CiteHandler = (n: number) => { title: string; href?: string } | null;

type InlineOptions = {
  onCite?: CiteHandler;
  onCiteClick?: (n: number) => void;
  /** Inside a link's label: no nested links or source chips, since an <a> cannot hold an <a>. */
  inLink?: boolean;
};

const INLINE =
  /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|\*\*(?=\S)([\s\S]+?)(?<=\S)\*\*|__(?=\S)([\s\S]+?)(?<=\S)__|~~(?=\S)([\s\S]+?)(?<=\S)~~|\*(?=\S)([^*\n]+?)(?<=\S)\*|(?<![\w])_(?=\S)([^_\n]+?)(?<=\S)_(?![\w])|!?\[([^\]\n]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\[\^?(\d{1,3})\](?!\()|(https?:\/\/[^\s<>)\]]+[^\s<>)\].,;:!?'"])/g;

/** Only http(s), mailto and in-app paths ever become a href; everything else is shown as text. */
export const safeHref = (raw: string): string | null => {
  // "/\\host" is read by browsers as "//host": an off-site link dressed up as an in-app one.
  if (raw.startsWith("/") && !raw.startsWith("//") && !raw.includes("\\")) return raw;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" || url.protocol === "mailto:"
      ? url.href
      : null;
  } catch {
    return null;
  }
};

export function renderInline(
  text: string,
  options: InlineOptions = {},
  keyPrefix = "",
): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let n = 0;
  const pushText = (value: string) => {
    if (!value) return;
    const parts = value.split("\n");
    parts.forEach((part, index) => {
      if (index) out.push(<br key={`${keyPrefix}b${n++}`} />);
      if (part) out.push(part);
    });
  };
  for (const match of text.matchAll(INLINE)) {
    const index = match.index ?? 0;
    pushText(text.slice(last, index));
    last = index + match[0].length;
    const key = `${keyPrefix}i${n++}`;
    if (match[1] !== undefined) out.push(<code key={key}>{match[2]}</code>);
    else if (match[3] !== undefined || match[4] !== undefined)
      out.push(<strong key={key}>{renderInline(match[3] ?? match[4] ?? "", options, key)}</strong>);
    else if (match[5] !== undefined)
      out.push(<s key={key}>{renderInline(match[5], options, key)}</s>);
    else if (match[6] !== undefined || match[7] !== undefined)
      out.push(<em key={key}>{renderInline(match[6] ?? match[7] ?? "", options, key)}</em>);
    else if (match[8] !== undefined) {
      const href = safeHref(match[9] ?? "");
      if (match[0].startsWith("!") || !href || options.inLink) pushText(match[8]);
      else
        out.push(
          <a
            key={key}
            href={href}
            {...(href.startsWith("/") ? {} : { target: "_blank", rel: "noreferrer noopener" })}
          >
            {renderInline(match[8], { ...options, inLink: true }, key)}
          </a>,
        );
    } else if (match[10] !== undefined) {
      const number = Number(match[10]);
      const source = options.inLink ? null : options.onCite?.(number);
      // A source's address comes from the web or a page, so it gets the same check as any link.
      const target = source?.href ? safeHref(source.href) : null;
      if (!source) pushText(match[0]);
      else if (!target && !options.onCiteClick)
        out.push(
          <span key={key} className="ai-cite" title={source.title}>
            {number}
          </span>,
        );
      else
        out.push(
          <a
            key={key}
            className="ai-cite"
            href={target ?? "#"}
            title={source.title}
            aria-label={`Source ${number}: ${source.title}`}
            onClick={(event) => {
              if (options.onCiteClick) {
                event.preventDefault();
                options.onCiteClick(number);
              }
            }}
            {...(target && !target.startsWith("/")
              ? { target: "_blank", rel: "noreferrer noopener" }
              : {})}
          >
            {number}
          </a>,
        );
    } else if (match[11] !== undefined) {
      const href = safeHref(match[11]);
      if (!href || options.inLink) pushText(match[11]);
      else
        out.push(
          <a key={key} href={href} target="_blank" rel="noreferrer noopener">
            {match[11].replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
          </a>,
        );
    }
  }
  pushText(text.slice(last));
  return out;
}

/** The writing caret, set inside the last block so it trails the newest words. */
const Caret = () => <span className="ai-caret" aria-hidden />;

const BlockView = memo(function BlockView({
  block,
  options,
  caret = false,
}: {
  block: Block;
  options: InlineOptions;
  /** This is the last block of text still being written: the caret goes at its end. */
  caret?: boolean;
}) {
  const end = caret ? <Caret /> : null;
  switch (block.type) {
    case "p":
      return (
        <p>
          {renderInline(block.text, options)}
          {end}
        </p>
      );
    case "h": {
      const Tag = `h${Math.min(4, block.level)}` as "h1" | "h2" | "h3" | "h4";
      return (
        <Tag>
          {renderInline(block.text, options)}
          {end}
        </Tag>
      );
    }
    case "code":
      return (
        <pre data-lang={block.lang || undefined}>
          <code>
            {block.text}
            {end}
          </code>
        </pre>
      );
    case "quote":
      return (
        <blockquote>
          <Blocks blocks={parseMarkdown(block.text)} options={options} caret={caret} />
        </blockquote>
      );
    case "hr":
      return (
        <>
          <hr />
          {end}
        </>
      );
    case "list": {
      const Tag = block.ordered ? "ol" : "ul";
      const lastItem = block.items.length - 1;
      return (
        <Tag start={block.ordered && block.start !== 1 ? block.start : undefined}>
          {block.items.map((item, index) => {
            const here = caret && index === lastItem;
            const nested = item.children.length > 0;
            return (
              <li key={index} className={item.task !== null ? "ai-md-task" : undefined}>
                {item.task !== null ? (
                  <>
                    <span
                      className="ai-md-check"
                      data-checked={item.task}
                      role="img"
                      aria-label={item.task ? "Done" : "Not done"}
                    />
                    <span>
                      {renderInline(item.text, options)}
                      {here && !nested ? <Caret /> : null}
                    </span>
                  </>
                ) : (
                  <>
                    {renderInline(item.text, options)}
                    {here && !nested ? <Caret /> : null}
                  </>
                )}
                {nested ? (
                  <Blocks blocks={item.children} options={options} caret={here} />
                ) : null}
              </li>
            );
          })}
        </Tag>
      );
    }
    case "table": {
      const lastRow = block.rows.length - 1;
      const lastCell = block.head.length - 1;
      return (
        <table>
          <thead>
            <tr>
              {block.head.map((cell, index) => (
                <th key={index} scope="col">
                  {renderInline(cell, options)}
                  {caret && lastRow < 0 && index === lastCell ? <Caret /> : null}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, r) => (
              <tr key={r}>
                {block.head.map((_, c) => (
                  <td key={c}>
                    {renderInline(row[c] ?? "", options)}
                    {caret && r === lastRow && c === lastCell ? <Caret /> : null}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    }
  }
});

function Blocks({
  blocks,
  options,
  caret = false,
}: {
  blocks: Block[];
  options: InlineOptions;
  caret?: boolean;
}) {
  const last = blocks.length - 1;
  return (
    <>
      {blocks.map((block, index) => (
        <Fragment key={index}>
          <BlockView block={block} options={options} caret={caret && index === last} />
        </Fragment>
      ))}
      {caret && last < 0 ? <Caret /> : null}
    </>
  );
}

/** Blocks whose source text is unchanged are the same object next render, so `memo` skips them. */
function useStableBlocks(source: string): Block[] {
  const cache = useMemo(() => new Map<string, Block>(), []);
  return useMemo(() => {
    const parsed = parseMarkdown(source);
    const next = new Map<string, Block>();
    const stable = parsed.map((block, index) => {
      const key = `${index}:${JSON.stringify(block)}`;
      const kept = cache.get(key) ?? block;
      next.set(key, kept);
      return kept;
    });
    cache.clear();
    for (const [key, block] of next) cache.set(key, block);
    return stable;
  }, [source, cache]);
}

export function AiMarkdown({
  text,
  streaming = false,
  size = "chat",
  className,
  onCite,
  onCiteClick,
}: {
  text: string;
  /** Shows the writing caret at the end of the newest words. */
  streaming?: boolean;
  /** "page" matches the editor's 16px body; "chat" is the 14px used in panels. */
  size?: "chat" | "page";
  className?: string;
  onCite?: CiteHandler;
  onCiteClick?: (n: number) => void;
}) {
  const blocks = useStableBlocks(text);
  const options = useMemo(() => ({ onCite, onCiteClick }), [onCite, onCiteClick]);
  return (
    <div className={cn("ai-md", className)} data-size={size}>
      <Blocks blocks={blocks} options={options} caret={streaming} />
    </div>
  );
}
