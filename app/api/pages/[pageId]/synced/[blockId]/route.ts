import { json, requireAuthContext, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { pageDocuments } from "@/server/db/schema";
import { blocksToPlainText } from "@/server/durable-objects/yjs-blocks";
import { requirePermission } from "@/server/permissions";
import { eq } from "drizzle-orm";

export const GET = route(async (_request, { params }) => {
  const { pageId, blockId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  const doc = await db().query.pageDocuments.findFirst({
    where: eq(pageDocuments.pageId, pageId),
  });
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
    text: block ? blocksToPlainText(block.children?.length ? block.children : [block]) : "",
  });
});
