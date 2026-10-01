"use client";

import { mentionText } from "@/lib/block-schema";
import { cn } from "@/lib/cn";
import { bgColorVar, calloutIconVar, notionColors, textColorVar } from "@/lib/colors";
import { fileSrc } from "@/lib/upload";
import {
  ArrowUpRight,
  Check,
  FileText,
  Globe,
  Music,
  Paperclip,
  PlayCircle,
  Table2,
} from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { Icon } from "../icon";

export const PREVIEW_BLOCK_LIMIT = 40;

type Block = {
  id?: string;
  type: string;
  props?: Record<string, any>;
  content?: any;
  children?: Block[];
};

type Budget = { left: number };

const SKIPPED = new Set(["tableOfContents", "breadcrumb", "pageBreak", "formEmbed"]);
const BULLETS = ["•", "◦", "▪"];
const ROMAN: [number, string][] = [
  [10, "x"],
  [9, "ix"],
  [5, "v"],
  [4, "iv"],
  [1, "i"],
];

const isColour = (value: unknown): value is string =>
  typeof value === "string" && value !== "default" && notionColors.includes(value as any);

const roman = (n: number) => {
  let out = "";
  for (const [value, glyph] of ROMAN)
    while (n >= value) {
      out += glyph;
      n -= value;
    }
  return out;
};

const letters = (n: number) => {
  let out = "";
  while (n > 0) {
    out = String.fromCharCode(97 + ((n - 1) % 26)) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
};

const listLabel = (n: number, depth: number) =>
  depth % 3 === 1 ? letters(n) : depth % 3 === 2 ? roman(Math.min(n, 39)) : String(n);

const blockStyle = (props: Record<string, any> | undefined): CSSProperties | undefined => {
  const style: CSSProperties = {};
  if (isColour(props?.textColor)) style.color = textColorVar(props.textColor);
  if (isColour(props?.backgroundColor)) style.background = bgColorVar(props.backgroundColor);
  return Object.keys(style).length ? style : undefined;
};

const plainText = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((node) =>
      typeof node === "string"
        ? node
        : typeof node?.text === "string"
          ? node.text
          : node?.type === "mention"
            ? mentionText(node.props)
            : plainText(node?.content),
    )
    .join("");
};

const hasText = (content: unknown) => plainText(content).trim().length > 0;

function imageSource(url: unknown): string | null {
  if (typeof url !== "string" || !url) return null;
  const match = /^\/api\/files\/([^/?#]+)/.exec(url);
  if (match) return fileSrc(match[1]!, "thumb");
  return /^https?:\/\//i.test(url) ? url : null;
}

function hostOf(url: unknown): string {
  if (typeof url !== "string") return "";
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function StyledText({ text, styles }: { text: string; styles?: Record<string, unknown> }) {
  const s = styles ?? {};
  const style: CSSProperties = {};
  if (isColour(s.textColor)) style.color = textColorVar(s.textColor);
  if (isColour(s.backgroundColor)) style.background = bgColorVar(s.backgroundColor);
  const lines = [s.underline ? "underline" : "", s.strike ? "line-through" : ""].filter(Boolean);
  if (lines.length) style.textDecorationLine = lines.join(" ");
  const className = cn(
    !!s.bold && "font-semibold",
    !!s.italic && "italic",
    !!s.code &&
      "rounded-[3px] bg-[rgba(135,131,120,0.15)] px-[0.3em] py-[0.05em] font-mono text-[0.85em] text-[#eb5757]",
  );
  if (!className && !Object.keys(style).length) return <>{text}</>;
  return (
    <span className={className || undefined} style={style}>
      {text}
    </span>
  );
}

const underlined = "underline decoration-[var(--text-quaternary)] underline-offset-2";

function InlineNode({ node }: { node: any }): ReactNode {
  if (typeof node === "string") return node;
  if (!node || typeof node !== "object") return null;
  if (node.type === "text")
    return <StyledText text={String(node.text ?? "")} styles={node.styles} />;
  if (node.type === "link")
    return (
      <span className={underlined}>
        <Inline content={node.content} />
      </span>
    );
  if (node.type === "mention") {
    const kind = node.props?.kind;
    const text = mentionText(node.props);
    if (kind === "page")
      return (
        <span className={cn("font-medium", underlined)}>
          <FileText size={11} className="mr-0.5 inline align-[-1px] text-[var(--text-tertiary)]" />
          {text}
        </span>
      );
    if (kind === "link") return <span className={underlined}>{text}</span>;
    return <span className="text-[var(--text-secondary)]">{text}</span>;
  }
  if (node.type === "inlineEquation")
    return <span className="font-mono text-[0.9em]">{String(node.props?.latex ?? "")}</span>;
  if (Array.isArray(node.content)) return <Inline content={node.content} />;
  return null;
}

function Inline({ content }: { content: unknown }) {
  if (typeof content === "string") return <>{content}</>;
  if (!Array.isArray(content)) return null;
  return (
    <>
      {content.map((node, i) => (
        <InlineNode key={i} node={node} />
      ))}
    </>
  );
}

function Marker({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex h-[1.55em] min-w-[16px] shrink-0 items-center justify-center pr-1 text-[var(--text-primary)]",
        className,
      )}
    >
      {children}
    </span>
  );
}

function nested(block: Block, budget: Budget, depth: number): ReactNode {
  if (!block.children?.length || budget.left <= 0) return null;
  return <div className="pl-[18px]">{renderBlocks(block.children, budget, depth + 1)}</div>;
}

function heading(block: Block, budget: Budget, depth: number, key: string, toggle: boolean) {
  const level = Math.min(6, Math.max(1, Number(block.props?.level) || 1));
  const size =
    level === 1
      ? "mt-3 text-[17px] leading-[1.3]"
      : level === 2
        ? "mt-2.5 text-[15px] leading-[1.3]"
        : level === 3
          ? "mt-2 text-[13.5px] leading-[1.35]"
          : "mt-1.5 text-[12.5px] leading-[1.4]";
  return (
    <div key={key} className={cn("mb-0.5 font-semibold", size)} style={blockStyle(block.props)}>
      <div className="flex">
        {toggle ? (
          <Marker className="h-[1.3em] text-[var(--text-tertiary)]">
            <span className="text-[0.6em]">▸</span>
          </Marker>
        ) : null}
        <span className="min-w-0 break-words">
          <Inline content={block.content} />
        </span>
      </div>
      {toggle ? null : nested(block, budget, depth)}
    </div>
  );
}

function renderBlock(
  block: Block,
  budget: Budget,
  depth: number,
  key: string,
  number: number,
): ReactNode {
  const props = block.props ?? {};
  switch (block.type) {
    case "heading":
      return heading(block, budget, depth, key, props.isToggleable === true);
    case "toggleHeading":
      return heading(block, budget, depth, key, true);
    case "bulletListItem":
    case "numberedListItem":
    case "toggleListItem":
    case "checkListItem": {
      const checked = block.type === "checkListItem" && props.checked === true;
      const marker =
        block.type === "bulletListItem" ? (
          <Marker>
            <span className="text-[1.1em]">{BULLETS[depth % BULLETS.length]}</span>
          </Marker>
        ) : block.type === "numberedListItem" ? (
          <Marker className="justify-start tabular-nums">{listLabel(number, depth)}.</Marker>
        ) : block.type === "toggleListItem" ? (
          <Marker className="text-[var(--text-tertiary)]">
            <span className="text-[0.75em]">▸</span>
          </Marker>
        ) : (
          <Marker>
            <span
              className={cn(
                "flex h-[12px] w-[12px] items-center justify-center rounded-[3px]",
                checked ? "bg-[var(--accent)] text-white" : "border-[1.5px] border-current",
              )}
            >
              {checked ? <Check size={9} strokeWidth={3.5} /> : null}
            </span>
          </Marker>
        );
      return (
        <div key={key} className="py-[1px]" style={blockStyle(props)}>
          <div className="flex">
            {marker}
            <span
              className={cn(
                "min-w-0 flex-1 whitespace-pre-wrap break-words",
                checked &&
                  "text-[var(--text-tertiary)] line-through decoration-[var(--text-quaternary)]",
              )}
            >
              <Inline content={block.content} />
            </span>
          </div>
          {block.type === "toggleListItem" ? null : nested(block, budget, depth)}
        </div>
      );
    }
    case "quote":
      return (
        <div
          key={key}
          className="my-1 border-l-[2px] border-current pl-2.5"
          style={blockStyle(props)}
        >
          <p className="whitespace-pre-wrap break-words">
            <Inline content={block.content} />
          </p>
          {block.children?.length ? renderBlocks(block.children, budget, depth + 1) : null}
        </div>
      );
    case "callout": {
      const colour = isColour(props.color) ? props.color : "default";
      const iconColour = isColour(props.iconColor) ? props.iconColor : colour;
      return (
        <div
          key={key}
          className={cn(
            "my-1 flex gap-2 rounded-[4px] px-2.5 py-2",
            colour === "default" && "shadow-[inset_0_0_0_1px_var(--border-strong)]",
          )}
          style={{ background: colour === "default" ? undefined : bgColorVar(colour) }}
        >
          <span aria-hidden className="flex h-[1.55em] w-4 shrink-0 items-center justify-center">
            {props.iconName ? (
              <Icon
                name={String(props.iconName)}
                size={13}
                style={{ color: calloutIconVar(iconColour) }}
              />
            ) : (
              <span className="text-[13px] leading-none">{String(props.icon || "💡")}</span>
            )}
          </span>
          <div className="min-w-0 flex-1" style={blockStyle(props)}>
            <p className="whitespace-pre-wrap break-words">
              <Inline content={block.content} />
            </p>
            {block.children?.length ? renderBlocks(block.children, budget, depth + 1) : null}
          </div>
        </div>
      );
    }
    case "codeBlock":
      return (
        <pre
          key={key}
          className="my-1 max-h-[132px] overflow-hidden whitespace-pre rounded-[4px] bg-[var(--bg-sidebar)] px-2.5 py-2 font-mono text-[10.5px] leading-[1.55] text-[var(--text-primary)]"
        >
          {plainText(block.content)}
        </pre>
      );
    case "divider":
      return <hr key={key} className="my-2 border-0 border-t border-[var(--border-strong)]" />;
    case "image": {
      const src = imageSource(props.url);
      if (!src) return null;
      return (
        <div key={key} className="my-1.5">
          <img
            src={src}
            alt={String(props.caption || props.name || "")}
            loading="lazy"
            decoding="async"
            className="max-h-[96px] max-w-[70%] rounded-[4px] object-cover"
          />
        </div>
      );
    }
    case "video":
    case "audio":
    case "file": {
      const FileIcon =
        block.type === "video" ? PlayCircle : block.type === "audio" ? Music : Paperclip;
      return (
        <div key={key} className="flex items-center gap-1.5 py-[1px] text-[var(--text-secondary)]">
          <FileIcon size={12} className="shrink-0" />
          <span className="truncate">{String(props.name || hostOf(props.url) || "File")}</span>
        </div>
      );
    }
    case "bookmark":
      return (
        <div
          key={key}
          className="my-1 rounded-[4px] border border-[var(--border-strong)] px-2.5 py-1.5"
        >
          <div className="truncate font-medium">{String(props.title || props.url || "")}</div>
          <div className="flex items-center gap-1 truncate text-[11px] text-[var(--text-tertiary)]">
            <Globe size={10} className="shrink-0" />
            <span className="truncate">{hostOf(props.url)}</span>
          </div>
        </div>
      );
    case "embed":
      return (
        <div key={key} className="flex items-center gap-1.5 py-[1px] text-[var(--text-secondary)]">
          <Globe size={12} className="shrink-0" />
          <span className="truncate">{hostOf(props.url) || "Embed"}</span>
        </div>
      );
    case "table": {
      const rows: any[] = Array.isArray(block.content?.rows) ? block.content.rows : [];
      if (!rows.length) return null;
      const headerRows = Number(block.content?.headerRows) || 0;
      return (
        <table key={key} className="my-1.5 w-full table-fixed border-collapse text-[11px]">
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                {(row?.cells ?? []).map((cell: any, c: number) => (
                  <td
                    key={c}
                    className={cn(
                      "truncate border border-[var(--border-strong)] px-1.5 py-0.5",
                      r < headerRows && "bg-[var(--bg-sidebar)] font-medium",
                    )}
                  >
                    <Inline content={Array.isArray(cell) ? cell : cell?.content} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    }
    case "childPage":
    case "linkToPage":
    case "pageEmbed":
      return (
        <div key={key} className="flex items-center gap-1.5 py-[1px]">
          <FileText size={13} className="shrink-0 text-[var(--text-tertiary)]" />
          <span className={cn("truncate font-medium", underlined)}>
            {String(props.title || "Untitled")}
          </span>
          {block.type === "linkToPage" ? (
            <ArrowUpRight size={11} className="shrink-0 text-[var(--text-tertiary)]" />
          ) : null}
        </div>
      );
    case "childDatabase":
    case "linkedDatabase":
    case "chart":
      return (
        <div key={key} className="flex items-center gap-1.5 py-[1px]">
          <Table2 size={13} className="shrink-0 text-[var(--text-tertiary)]" />
          <span className="truncate font-medium">{String(props.title || "Untitled database")}</span>
        </div>
      );
    case "equation":
      return props.latex ? (
        <div key={key} className="my-1 truncate text-center font-mono text-[11px]">
          {String(props.latex)}
        </div>
      ) : null;
    case "button":
      return (
        <div key={key} className="py-[1px]">
          <span className="inline-flex h-[20px] items-center rounded-[4px] border border-[var(--border-strong)] px-2 text-[11px]">
            {String(props.label || "Button")}
          </span>
        </div>
      );
    case "columnList":
      return (
        <div key={key} className="flex gap-3">
          {(block.children ?? []).map((column, i) => (
            <div key={column.id ?? i} className="min-w-0 flex-1">
              {renderBlocks(column.children ?? [], budget, depth)}
            </div>
          ))}
        </div>
      );
    case "column":
    case "syncedBlock":
      return block.children?.length ? (
        <div key={key}>{renderBlocks(block.children, budget, depth)}</div>
      ) : null;
    default: {
      if (!hasText(block.content))
        return block.children?.length ? (
          <div key={key}>
            <div className="h-[8px]" />
            {nested(block, budget, depth)}
          </div>
        ) : (
          <div key={key} className="h-[8px]" />
        );
      return (
        <div key={key} className="py-[1px]" style={blockStyle(props)}>
          <p className="whitespace-pre-wrap break-words">
            <Inline content={block.content} />
          </p>
          {nested(block, budget, depth)}
        </div>
      );
    }
  }
}

function renderBlocks(blocks: Block[], budget: Budget, depth: number): ReactNode[] {
  const out: ReactNode[] = [];
  let number = 0;
  blocks.forEach((block, i) => {
    if (!block || typeof block.type !== "string" || budget.left <= 0) return;
    if (SKIPPED.has(block.type)) return;
    const container =
      block.type === "columnList" || block.type === "column" || block.type === "syncedBlock";
    if (!container) budget.left--;
    if (block.type === "numberedListItem") {
      const start = Number(block.props?.start);
      number = number > 0 ? number + 1 : Number.isFinite(start) && start > 0 ? start : 1;
    } else number = 0;
    out.push(renderBlock(block, budget, depth, block.id ?? `b${i}`, number));
  });
  return out;
}

export function BlockPreview({
  blocks,
  limit = PREVIEW_BLOCK_LIMIT,
  className,
}: {
  blocks: unknown[];
  limit?: number;
  className?: string;
}) {
  const content = renderBlocks(blocks as Block[], { left: limit }, 0);
  return (
    <div
      className={cn(
        "text-[12px] leading-[1.55] text-[var(--text-primary)] [&>:first-child]:mt-0",
        className,
      )}
    >
      {content}
    </div>
  );
}

export const isEmptyDocument = (blocks: unknown[]): boolean =>
  !(blocks as Block[]).some(
    (block) =>
      block &&
      (block.type !== "paragraph" || hasText(block.content) || (block.children?.length ?? 0) > 0),
  );
