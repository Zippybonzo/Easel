import { json, requireAuthContext, route } from "@/server/api/handler";
import { db, first } from "@/server/db/client";
import { pageDocuments } from "@/server/db/schema";
import { blocksToPlainText } from "@/server/durable-objects/yjs-blocks";
import { requirePermission } from "@/server/permissions";
import { eq } from "drizzle-orm";

async function countCopies(pageId: string, blockId: string): Promise<number> {
  const row = await first<{ n: number }>(
    `SELECT COUNT(DISTINCT b.page_id) AS n
     FROM page_block_index b
     JOIN pages src ON src.id = ?
     JOIN pages p ON p.id = b.page_id AND p.workspace_id = src.workspace_id AND p.archived = 0
     JOIN page_documents d ON d.page_id = b.page_id
     WHERE b.ref_page_id = ? AND b.block_type = 'syncedBlock' AND instr(d.snapshot_json, ?) > 0`,
    [pageId, pageId, `"sourceBlockId":${JSON.stringify(blockId)}`],
  );
  return Number(row?.n ?? 0);
}

export const GET = route(async (request, { params }) => {
  const { pageId, blockId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  const countOnly = new URL(request.url).searchParams.get("count") === "1";
  if (countOnly) return json({ places: 1 + (await countCopies(pageId, blockId)) });
  const [doc, copies] = await Promise.all([
    db().query.pageDocuments.findFirst({
      columns: { snapshotJson: true },
      where: eq(pageDocuments.pageId, pageId),
    }),
    countCopies(pageId, blockId),
  ]);
  const find = (blocks: any[]): any => {
    for (const block of blocks ?? []) {
      if (block.id === blockId) return block;
      const child = find(block.children ?? []);
      if (child) return child;
    }
    return null;
  };
  const block = find((doc?.snapshotJson ?? []) as any[]);
  return json({
    block,
    places: 1 + copies,
    text: block ? blocksToPlainText(block.children?.length ? block.children : [block]) : "",
  });
});
