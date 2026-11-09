import type { Shape } from "@/lib/whiteboard/model";
import { type StoredState, boardsFromState, whiteboardBlockIds } from "@/lib/whiteboard/ydoc";
import { first } from "../db/client";
import type { Block } from "./markdown";

/** A whiteboard block carrying its shapes for the exporters; not part of the stored snapshot. */
export type WhiteboardBlock = Block & { whiteboard?: Shape[] };

/**
 * Board content lives in the page's Yjs state, not in the block snapshot. Attach each
 * whiteboard block's shapes so the HTML/Markdown exporters can draw them.
 */
export function attachWhiteboards(blocks: Block[], state: StoredState): Block[] {
  if (!whiteboardBlockIds(blocks).size) return blocks;
  const boards = boardsFromState(state);
  const walk = (list: Block[]): Block[] =>
    list.map((block) => {
      const children = block.children?.length ? walk(block.children) : block.children;
      if (block.type !== "whiteboard")
        return children === block.children ? block : { ...block, children };
      return { ...block, children, whiteboard: boards.get(block.id) ?? [] } as WhiteboardBlock;
    });
  return walk(blocks);
}

export async function withWhiteboards(pageId: string, blocks: Block[]): Promise<Block[]> {
  if (!whiteboardBlockIds(blocks).size) return blocks;
  const row = await first<{ yjs_state: StoredState }>(
    "SELECT yjs_state FROM page_documents WHERE page_id = ?",
    [pageId],
  );
  return attachWhiteboards(blocks, row?.yjs_state);
}
