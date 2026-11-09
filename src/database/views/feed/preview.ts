export const PREVIEW_BLOCKS = 3;
export const FULL_BLOCKS = 60;
export const BLOCK_CHARS = 320;
export const FULL_BLOCK_CHARS = 1200;

type BlockNode = {
  type?: string;
  content?: unknown;
  children?: unknown;
};

const SKIPPED = new Set(["image", "video", "audio", "file", "divider", "pageBreak", "whiteboard"]);

function inlineText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((node) => {
      if (typeof node === "string") return node;
      const n = node as { text?: unknown; content?: unknown } | null;
      if (typeof n?.text === "string") return n.text;
      return inlineText(n?.content);
    })
    .join("");
}

function tableText(content: unknown): string {
  const rows = (content as { rows?: { cells?: unknown[] }[] } | null)?.rows;
  if (!Array.isArray(rows)) return "";
  return rows
    .map((row) =>
      (row.cells ?? [])
        .map((cell) => inlineText((cell as { content?: unknown } | null)?.content ?? cell))
        .filter(Boolean)
        .join(" · "),
    )
    .filter(Boolean)
    .join(" / ");
}

export function blockText(block: BlockNode): string {
  if (!block || typeof block !== "object" || SKIPPED.has(block.type ?? "")) return "";
  const content = block.content as { type?: string } | unknown[] | undefined;
  const raw =
    content && !Array.isArray(content) && content.type === "tableContent"
      ? tableText(content)
      : inlineText(content);
  return raw.replace(/\s+/g, " ").trim();
}

export function extractPreview(blocks: unknown, options: { full?: boolean } = {}): string[] {
  if (!Array.isArray(blocks)) return [];
  const maxBlocks = options.full ? FULL_BLOCKS : PREVIEW_BLOCKS;
  const maxChars = options.full ? FULL_BLOCK_CHARS : BLOCK_CHARS;
  const out: string[] = [];
  const visit = (list: unknown[], depth: number) => {
    for (const block of list) {
      if (out.length >= maxBlocks) return;
      const text = blockText(block as BlockNode);
      if (text) out.push(text.length > maxChars ? `${text.slice(0, maxChars).trimEnd()}…` : text);
      const children = (block as BlockNode | null)?.children;
      if (Array.isArray(children) && depth < 4) visit(children, depth + 1);
    }
  };
  visit(blocks, 0);
  return out;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function relativeTime(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return "";
  const time = new Date(iso).getTime();
  if (!Number.isFinite(time)) return "";
  const diff = Math.max(0, now - time);
  if (diff < MINUTE) return "Just now";
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)}m ago`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h ago`;
  if (diff < 7 * DAY) return `${Math.floor(diff / DAY)}d ago`;
  const date = new Date(time);
  const sameYear = date.getUTCFullYear() === new Date(now).getUTCFullYear();
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}
