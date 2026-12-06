"use client";

import { mentionText } from "@/lib/block-schema";
import { cn } from "@/lib/cn";
import { bgColorVar, calloutIconVar, notionColors, textColorVar } from "@/lib/colors";
import { parseConfig } from "@/lib/grafana/config";
import { fileSrc } from "@/lib/upload";
import {
  Activity,
  ArrowUpRight,
  Check,
  ChevronRight,
  FileText,
  Globe,
  Music,
  Paperclip,
  PlayCircle,
  Table2,
} from "@/ui/icons";
import { type CSSProperties, type ReactNode, useCallback, useMemo, useState } from "react";
import { Icon } from "../icon";

export const PREVIEW_BLOCK_LIMIT = 40;

type Block = {
  id?: string;
  type: string;
  props?: Record<string, any>;
  content?: any;
  children?: Block[];
};

type Budget = {
  left: number;
  /** Blocks whose expanded state is flipped away from their default. */
  flipped: ReadonlySet<string>;
  /** The block chosen as the jump target. */
  selected: string | null;
  flip: (id: string) => void;
  select?: (id: string) => void;
};

const isOpen = (ctx: Budget, id: string | undefined, defaultOpen: boolean) =>
  id ? defaultOpen !== ctx.flipped.has(id) : defaultOpen;

const isToggle = (block: Block) =>
  block.type === "toggleListItem" ||
  block.type === "toggleHeading" ||
  (block.type === "heading" && block.props?.isToggleable === true);

/**
 * Ids of the collapsed-by-default toggles that contain `id`, outermost first, or null when the
 * block is not in the tree. Opening these reveals the block.
 */
export function toggleAncestors(blocks: unknown[], id: string): string[] | null {
  const walk = (list: Block[], trail: string[]): string[] | null => {
    for (const block of list) {
      if (!block) continue;
      if (block.id === id) return trail;
      if (block.children?.length) {
        const next = block.id && isToggle(block) ? [...trail, block.id] : trail;
        const found = walk(block.children, next);
        if (found) return found;
      }
    }
    return null;
  };
  return walk(blocks as Block[], []);
}

/** The text of the block with this id, for labelling it outside the preview. */
export function blockText(blocks: unknown[], id: string): string | null {
  const walk = (list: Block[]): string | null => {
    for (const block of list) {
      if (!block) continue;
      if (block.id === id) return plainText(block.content).trim() || null;
      const found = block.children?.length ? walk(block.children) : null;
      if (found) return found;
    }
    return null;
  };
  return walk(blocks as Block[]);
}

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
      "rounded-[4px] bg-[var(--code-inline-bg)] px-[0.3em] py-[0.05em] font-mono text-[0.85em] text-[var(--code-inline-text)]",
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
          <FileText
            size={14}
            aria-hidden
            className="mr-0.5 inline align-[-3px] text-[var(--text-tertiary)]"
          />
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
        "flex h-[1.55em] min-w-[18px] shrink-0 items-center justify-center pr-1 text-[var(--text-primary)]",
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

function Disclosure({
  open,
  onClick,
  className,
  children,
}: {
  open: boolean;
  onClick: () => void;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={open ? "Collapse" : "Expand"}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn(
        "easel-hover mr-0.5 flex h-[1.55em] w-4 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]",
        className,
      )}
    >
      {children ?? (
        <ChevronRight size={14} aria-hidden className="easel-chevron" data-open={open} />
      )}
    </button>
  );
}

/** The text of a block that can be picked as the jump target. */
function Target({
  id,
  ctx,
  children,
  className,
}: {
  id: string | undefined;
  ctx: Budget;
  children: ReactNode;
  className?: string;
}) {
  if (!id || !ctx.select)
    return <span className={cn("min-w-0 flex-1 break-words", className)}>{children}</span>;
  const selected = ctx.selected === id;
  return (
    <button
      type="button"
      data-preview-target={id}
      aria-pressed={selected}
      title="Jump to this block when opening"
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => ctx.select?.(id)}
      className={cn(
        "easel-hover -mx-1 min-w-0 flex-1 cursor-pointer rounded-[4px] px-1 py-[1px] text-left break-words hover:bg-[var(--bg-hover)]",
        selected && "bg-[var(--accent-bg)] text-[var(--accent)] hover:bg-[var(--accent-bg)]",
        className,
      )}
    >
      {children}
    </button>
  );
}

function heading(block: Block, budget: Budget, depth: number, key: string, toggle: boolean) {
  const level = Math.min(6, Math.max(1, Number(block.props?.level) || 1));
  const size =
    level === 1
      ? "mt-3 text-[16px] leading-[1.3]"
      : level === 2
        ? "mt-2.5 text-[14px] leading-[1.35]"
        : level === 3
          ? "mt-2 text-[13px] leading-[1.4]"
          : "mt-1.5 text-[12px] leading-[1.55]";
  const open = toggle && isOpen(budget, block.id, false);
  return (
    <div
      key={key}
      data-preview-id={block.id}
      className={cn("mb-0.5 font-semibold", size)}
      style={blockStyle(block.props)}
    >
      <div className="flex">
        {toggle && block.id ? (
          <Disclosure
            open={open}
            onClick={() => budget.flip(block.id as string)}
            className="h-[1.3em]"
          />
        ) : toggle ? (
          <Marker className="h-[1.3em] text-[var(--text-tertiary)]">
            <ChevronRight size={14} />
          </Marker>
        ) : null}
        <Target id={block.id} ctx={budget}>
          <Inline content={block.content} />
        </Target>
      </div>
      {toggle && !open ? null : nested(block, budget, depth)}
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
      const toggleItem = block.type === "toggleListItem";
      const hasChildren = !!block.children?.length;
      const toggleOpen = toggleItem && isOpen(budget, block.id, false);
      // Plain list items with children start expanded but can be folded away.
      const foldable = !toggleItem && hasChildren && !!block.id;
      const folded = foldable && !isOpen(budget, block.id, true);
      const marker =
        block.type === "bulletListItem" ? (
          <Marker>
            <span className="text-[1.1em]">{BULLETS[depth % BULLETS.length]}</span>
          </Marker>
        ) : block.type === "numberedListItem" ? (
          <Marker className="justify-start tabular-nums">{listLabel(number, depth)}.</Marker>
        ) : block.type === "toggleListItem" ? (
          <Marker className="text-[var(--text-tertiary)]">
            <ChevronRight size={14} />
          </Marker>
        ) : (
          <Marker>
            <span
              className={cn(
                "flex h-[12px] w-[12px] items-center justify-center rounded-[3px]",
                checked ? "bg-[var(--accent-fill)] text-white" : "border-[1.5px] border-current",
              )}
            >
              {checked ? <Check size={10} strokeWidth={3} /> : null}
            </span>
          </Marker>
        );
      return (
        <div
          key={key}
          data-preview-id={block.id}
          className="group/item relative py-[1px]"
          style={blockStyle(props)}
        >
          {foldable ? (
            <button
              type="button"
              aria-expanded={!folded}
              aria-label={folded ? "Expand list item" : "Collapse list item"}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => budget.flip(block.id as string)}
              className="easel-hover absolute -left-[17px] top-[1px] flex h-[1.55em] w-4 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] opacity-0 transition-opacity hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:opacity-100 group-hover/item:opacity-100 group-focus-within/item:opacity-100 [@media(pointer:coarse)]:opacity-100"
            >
              <ChevronRight size={14} aria-hidden className="easel-chevron" data-open={!folded} />
            </button>
          ) : null}
          <div className="flex">
            {marker}
            <Target
              id={toggleItem ? block.id : undefined}
              ctx={budget}
              className={cn(
                "whitespace-pre-wrap",
                checked &&
                  "text-[var(--text-tertiary)] line-through decoration-[var(--text-quaternary)]",
              )}
            >
              <Inline content={block.content} />
            </Target>
          </div>
          {toggleItem
            ? toggleOpen
              ? nested(block, budget, depth)
              : null
            : folded
              ? null
              : nested(block, budget, depth)}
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
            "my-1 flex gap-1.5 rounded-[4px] px-2.5 py-2",
            colour === "default" && "shadow-[inset_0_0_0_1px_var(--border-strong)]",
          )}
          style={{ background: colour === "default" ? undefined : bgColorVar(colour) }}
        >
          <span
            aria-hidden
            className="flex h-[1.55em] w-[18px] shrink-0 items-center justify-center"
          >
            {props.iconName ? (
              <Icon
                name={String(props.iconName)}
                size={14}
                style={{ color: calloutIconVar(iconColour) }}
              />
            ) : (
              <span className="text-[13px] leading-none text-[var(--emoji-ink)]">
                {String(props.icon || "💡")}
              </span>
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
          className="my-1 max-h-[132px] overflow-hidden whitespace-pre rounded-[4px] bg-[var(--bg-sidebar)] px-2.5 py-2 font-mono text-[11px] leading-[1.55] text-[var(--text-primary)]"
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
        <div key={key} className="my-1">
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
          <FileIcon size={14} aria-hidden className="shrink-0" />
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
          <div className="flex items-center gap-1 truncate text-[11px] text-[var(--text-secondary)]">
            <Globe size={14} aria-hidden className="shrink-0 text-[var(--text-tertiary)]" />
            <span className="truncate">{hostOf(props.url)}</span>
          </div>
        </div>
      );
    case "embed":
      return (
        <div key={key} className="flex items-center gap-1.5 py-[1px] text-[var(--text-secondary)]">
          <Globe size={14} aria-hidden className="shrink-0" />
          <span className="truncate">{hostOf(props.url) || "Embed"}</span>
        </div>
      );
    case "table": {
      const rows: any[] = Array.isArray(block.content?.rows) ? block.content.rows : [];
      if (!rows.length) return null;
      const headerRows = Number(block.content?.headerRows) || 0;
      return (
        <table key={key} className="my-1 w-full table-fixed border-collapse text-[11px]">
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
          <FileText size={14} aria-hidden className="shrink-0 text-[var(--text-tertiary)]" />
          <span className={cn("truncate font-medium", underlined)}>
            {String(props.title || "Untitled")}
          </span>
          {block.type === "linkToPage" ? (
            <ArrowUpRight size={14} aria-hidden className="shrink-0 text-[var(--text-tertiary)]" />
          ) : null}
        </div>
      );
    case "childDatabase":
    case "linkedDatabase":
    case "chart":
      return (
        <div key={key} className="flex items-center gap-1.5 py-[1px]">
          <Table2 size={14} aria-hidden className="shrink-0 text-[var(--text-tertiary)]" />
          <span className="truncate font-medium">{String(props.title || "Untitled database")}</span>
        </div>
      );
    case "grafana": {
      const title = parseConfig(props.config).title;
      return (
        <div key={key} className="flex items-center gap-1.5 py-[1px]">
          <Activity size={14} aria-hidden className="shrink-0 text-[var(--text-tertiary)]" />
          <span className="truncate font-medium">{title || "Grafana chart"}</span>
        </div>
      );
    }
    case "equation":
      return props.latex ? (
        <div key={key} className="my-1 truncate text-center font-mono text-[11px]">
          {String(props.latex)}
        </div>
      ) : null;
    case "button":
      return (
        <div key={key} className="py-[1px]">
          <span className="inline-flex h-5 items-center rounded-[4px] border border-[var(--border-strong)] px-2 text-[11px] font-medium">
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
    case "tab":
      return (
        <div key={key}>
          <div className="pt-1 text-[12px] font-medium text-[var(--text-secondary)]">
            {String(props.title || "Untitled")}
          </div>
          {renderBlocks(block.children ?? [], budget, depth)}
        </div>
      );
    case "tabs":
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
      block.type === "columnList" ||
      block.type === "column" ||
      block.type === "syncedBlock" ||
      block.type === "tabs";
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
  selectedId = null,
  onSelect,
  expandedIds,
}: {
  blocks: unknown[];
  limit?: number;
  className?: string;
  /** The block picked as the jump target; marked in the preview. */
  selectedId?: string | null;
  /** Makes headings and toggles clickable. Omit for a plain read-only preview. */
  onSelect?: (id: string) => void;
  /** Toggles to force open, e.g. the ancestors of a block revealed from the outline. */
  expandedIds?: readonly string[];
}) {
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(() => new Set());
  const flip = useCallback((id: string) => {
    setFlipped((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);
  // Forced-open toggles are expressed as flips, so only flip the ones still closed.
  const [seenExpanded, setSeenExpanded] = useState<readonly string[] | undefined>(undefined);
  if (expandedIds !== seenExpanded) {
    setSeenExpanded(expandedIds);
    if (expandedIds?.length) {
      const closed = expandedIds.filter((id) => !flipped.has(id));
      if (closed.length) setFlipped(new Set([...flipped, ...closed]));
    }
  }
  const content = useMemo(
    () =>
      renderBlocks(
        blocks as Block[],
        { left: limit, flipped, selected: selectedId, flip, select: onSelect },
        0,
      ),
    [blocks, limit, flipped, selectedId, flip, onSelect],
  );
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
