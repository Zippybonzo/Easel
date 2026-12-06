import { notFound } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { markdownBlocks } from "@/server/ai/agent/tools/write";
import { requireAi } from "@/server/ai/config";
import { assistantMessage, requireThread } from "@/server/ai/threads";
import { json, parseBody, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { createPage } from "@/server/db/queries/pages";
import { pageDocuments } from "@/server/db/schema";
import { blocksToPlainText } from "@/server/durable-objects/yjs-blocks";
import { enqueue } from "@/server/queue/producer";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { turnText } from "@/ui/ai/agent/parts";
import { eq } from "drizzle-orm";
import { z } from "zod";

/** "Save as page": an answer becomes a page in the person's Private section. */
export const POST = route(async (request, { params }) => {
  const { threadId } = await params;
  const ctx = await requireWorkspaceContext();
  await requireAi(ctx, "agent");
  if (ctx.role === "guest") throw notFound();
  const thread = await requireThread(ctx.workspace.id, ctx.user.id, threadId);
  const { messageId } = await parseBody(request, z.object({ messageId: z.string().max(64) }));
  const message = await assistantMessage(thread.id, messageId);
  if (!message) throw notFound("That answer is no longer here");
  // Citation markers mean nothing outside the chat.
  let text = turnText(message.turn).replace(/\s?\[\d{1,3}\](?!\()/g, "");
  const heading = /^\s*#{1,3}\s+(.+)\n/.exec(text);
  const title =
    (heading?.[1] ?? thread.title ?? "").trim().slice(0, 200) || "Saved from Easel Agent";
  if (heading) text = text.slice(heading[0].length);
  const sources = message.turn.cites.filter((c) => c.pageId || c.url);
  if (sources.length)
    text += `\n\n## Sources\n${sources
      .map((c) => `- [${c.title}](${c.url ?? `/${c.pageId}`})`)
      .join("\n")}`;
  const page = await createPage({
    parentType: "workspace_private",
    parentId: null,
    title,
    actorId: ctx.user.id,
    workspaceId: ctx.workspace.id,
  });
  const blocks = markdownBlocks(text, title);
  await db()
    .update(pageDocuments)
    .set({ snapshotJson: blocks, plainText: blocksToPlainText(blocks), updatedAt: nowIso() })
    .where(eq(pageDocuments.pageId, page.id));
  await enqueue({ type: "index_page", pageId: page.id });
  return json({ id: page.id, title }, { status: 201 });
});
