import { inlineToPlain } from "@/lib/rich-text";
import { eq } from "drizzle-orm";
import type { SessionUser } from "../../../auth/session";
import { db } from "../../../db/client";
import { pageDocuments } from "../../../db/schema";
import { type Block, blocksToMarkdown } from "../../../export/markdown";
import { collectSyncedRefs, resolveSyncedCopies } from "../../../export/synced";

/**
 * Page bodies as the model reads them: markdown, capped and paged so one long page cannot fill
 * the context. With `withIds`, every top-level block starts with its id in a short tag
 * (`⟦b:<id>⟧`) so the model can point at a block when it edits or suggests.
 */

export const PAGE_CHUNK_CHARS = 9000;

/**
 * A page's blocks with synced copies filled in from their sources. `allow` says which source
 * pages the run may read: a synced block whose source is out of reach (an excluded teamspace,
 * outside a custom agent's scope) is left empty rather than filled in, so a page the run may
 * read cannot carry text from one it may not.
 */
export async function pageBlocks(
  pageId: string,
  viewer: SessionUser,
  workspaceId: string,
  allow?: (sourcePageId: string) => Promise<boolean>,
): Promise<Block[]> {
  const doc = await db().query.pageDocuments.findFirst({
    columns: { snapshotJson: true },
    where: eq(pageDocuments.pageId, pageId),
  });
  const blocks = (Array.isArray(doc?.snapshotJson) ? doc.snapshotJson : []) as Block[];
  if (!allow) return resolveSyncedCopies(blocks, viewer, workspaceId);
  const blocked = new Set<string>();
  for (const id of new Set(collectSyncedRefs(blocks).map((r) => r.pageId)))
    if (!(await allow(id))) blocked.add(id);
  return resolveSyncedCopies(
    blocked.size ? withoutSources(blocks, blocked) : blocks,
    viewer,
    workspaceId,
  );
}

/** Cuts the link from synced blocks that point at `blocked` pages, so nothing is filled in. */
function withoutSources(blocks: Block[], blocked: Set<string>): Block[] {
  return (blocks ?? []).map((block) => {
    const source = block.props?.sourcePageId;
    const props =
      block.type === "syncedBlock" && typeof source === "string" && blocked.has(source)
        ? { ...block.props, sourcePageId: "", sourceBlockId: "" }
        : block.props;
    return {
      ...block,
      props,
      children: block.children?.length ? withoutSources(block.children, blocked) : block.children,
    };
  });
}

export const blockTag = (id: string) => `⟦b:${id}⟧`;

/**
 * A block id as the model passes it back. `read_page` tags blocks `⟦b:ID⟧`, and models often
 * copy the whole tag, so the wrapper is peeled off rather than reported as an unknown block.
 */
export const cleanBlockId = (v: unknown): string | null => {
  const raw = typeof v === "string" ? v.trim().slice(0, 80) : "";
  const id = /^⟦b:(.*?)⟧?$/.exec(raw)?.[1] ?? raw;
  return id.trim().slice(0, 64) || null;
};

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
