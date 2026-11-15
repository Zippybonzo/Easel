import { inlineToPlain } from "@/lib/rich-text";
import { eq } from "drizzle-orm";
import type { SessionUser } from "../../../auth/session";
import { db } from "../../../db/client";
import { pageDocuments } from "../../../db/schema";
import { type Block, blocksToMarkdown } from "../../../export/markdown";
import { resolveSyncedCopies } from "../../../export/synced";

/**
 * Page bodies as the model reads them: markdown, capped and paged so one long page cannot fill
 * the context. With `withIds`, every top-level block starts with its id in a short tag
 * (`⟦b:<id>⟧`) so the model can point at a block when it edits or suggests.
 */

export const PAGE_CHUNK_CHARS = 9000;

export async function pageBlocks(
  pageId: string,
  viewer: SessionUser,
  workspaceId: string,
): Promise<Block[]> {
  const doc = await db().query.pageDocuments.findFirst({
    columns: { snapshotJson: true },
    where: eq(pageDocuments.pageId, pageId),
  });
  const blocks = (Array.isArray(doc?.snapshotJson) ? doc.snapshotJson : []) as Block[];
  return resolveSyncedCopies(blocks, viewer, workspaceId);
}

export const blockTag = (id: string) => `⟦b:${id}⟧`;

/** One line per top-level block, nested children indented beneath it. */
export function blocksForModel(blocks: Block[], withIds: boolean): string {
  if (!withIds) return blocksToMarkdown(blocks);
  return blocks
    .map((block) => {
      const body = blocksToMarkdown([block]).trim();
      return `${blockTag(block.id)} ${body || "(empty)"}`;
    })
    .join("\n");
}

/** A window of `text` starting at `offset`, ending on a line break where possible. */
export function window(
  text: string,
  offset = 0,
  max = PAGE_CHUNK_CHARS,
): { text: string; nextOffset: number | null } {
  const start = Math.max(0, Math.min(offset, text.length));
  if (text.length - start <= max) return { text: text.slice(start), nextOffset: null };
  let end = start + max;
  const newline = text.lastIndexOf("\n", end);
  if (newline > start + max * 0.6) end = newline;
  return { text: text.slice(start, end), nextOffset: end };
}

/** Every block in a tree, depth first, with its plain text. */
export function flattenBlocks(blocks: Block[], out: Map<string, Block> = new Map()) {
  for (const block of blocks ?? []) {
    if (block?.id) out.set(block.id, block);
    if (block?.children?.length) flattenBlocks(block.children, out);
  }
  return out;
}

export const blockPlainText = (block: Block): string => {
  if (block.type === "table") {
    const rows = (block.content as { rows?: { cells?: unknown[] }[] } | undefined)?.rows ?? [];
    return rows
      .map((row) =>
        (row.cells ?? [])
          .map((cell) =>
            inlineToPlain((cell as { content?: unknown })?.content ?? cell).replace(/\s+/g, " "),
          )
          .join(" | "),
      )
      .join("\n");
  }
  return inlineToPlain(block.content);
};
