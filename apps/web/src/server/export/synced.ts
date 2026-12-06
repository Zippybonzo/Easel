import type { SessionUser } from "../auth/session";
import { all } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { filterVisiblePageIds } from "../permissions/resolve";
import type { Block } from "./markdown";

const MAX_SOURCES = 50;

const refKey = (pageId: string, blockId: string) => `${pageId}:${blockId}`;

export function collectSyncedRefs(blocks: Block[]): { pageId: string; blockId: string }[] {
  const out = new Map<string, { pageId: string; blockId: string }>();
  const walk = (list: Block[]) => {
    for (const block of list ?? []) {
      const pageId = block.props?.sourcePageId;
      const blockId = block.props?.sourceBlockId;
      if (block.type === "syncedBlock" && typeof pageId === "string" && pageId && blockId)
        out.set(refKey(pageId, String(blockId)), { pageId, blockId: String(blockId) });
      if (block.children?.length) walk(block.children);
    }
  };
  walk(blocks);
  return [...out.values()];
}

export function findBlock(blocks: Block[], id: string): Block | null {
  for (const block of blocks ?? []) {
    if (block.id === id) return block;
    const child = findBlock(block.children ?? [], id);
    if (child) return child;
  }
  return null;
}

export function applySyncedSources(blocks: Block[], sources: Map<string, Block[]>): Block[] {
  return (blocks ?? []).map((block) => {
    const pageId = block.props?.sourcePageId;
    const blockId = block.props?.sourceBlockId;
    if (block.type === "syncedBlock" && pageId && blockId) {
      const children = sources.get(refKey(String(pageId), String(blockId)));
      return { ...block, children: children ?? [] };
    }
    return block.children?.length
      ? { ...block, children: applySyncedSources(block.children, sources) }
      : block;
  });
}

export async function resolveSyncedCopies(
  blocks: Block[],
  viewer: SessionUser | null,
  workspaceId: string | null,
): Promise<Block[]> {
  const refs = collectSyncedRefs(blocks).slice(0, MAX_SOURCES);
  if (!refs.length || !workspaceId) return blocks;
  const pageIds = [...new Set(refs.map((r) => r.pageId))];
  const visible = await filterVisiblePageIds(viewer, pageIds);
  const allowed = pageIds.filter((id) => visible.has(id));
  const docs = new Map<string, Block[]>();
  for (const slice of chunked(allowed, 80)) {
    const rows = await all<{ page_id: string; snapshot_json: string | null }>(
      `SELECT d.page_id, d.snapshot_json FROM page_documents d
       JOIN pages p ON p.id = d.page_id
       WHERE d.page_id IN (${placeholders(slice)}) AND p.workspace_id = ? AND p.archived = 0`,
      [...slice, workspaceId],
    );
    for (const row of rows) {
      try {
        docs.set(row.page_id, JSON.parse(row.snapshot_json ?? "[]"));
      } catch {
        docs.set(row.page_id, []);
      }
    }
  }
  const sources = new Map<string, Block[]>();
  for (const ref of refs) {
    const doc = docs.get(ref.pageId);
    const source = doc ? findBlock(doc, ref.blockId) : null;
    if (source) sources.set(refKey(ref.pageId, ref.blockId), source.children ?? []);
  }
  return applySyncedSources(blocks, sources);
}
