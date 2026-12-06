import { workspacePath } from "@/lib/paths";
import { db } from "@/server/db/client";
import { aiThreads } from "@/server/db/schema";
import { requireShellContext } from "@/server/tenancy/shell";
import { AgentChatPage } from "@/ui/ai/agent/hub";
import { PageChrome } from "@/ui/app/shell";
import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";

export const metadata = { title: "Easel Agent" };

/** A conversation, full page. Only its owner can open it; anyone else gets a 404. */
export default async function AgentChatRoute({
  params,
}: {
  params: Promise<{ threadId: string }>;
}) {
  const { threadId } = await params;
  const ctx = await requireShellContext();
  const thread = await db().query.aiThreads.findFirst({
    columns: { id: true, title: true },
    where: and(
      eq(aiThreads.id, threadId),
      eq(aiThreads.workspaceId, ctx.workspace.id),
      eq(aiThreads.userId, ctx.user.id),
    ),
  });
  // A thread that is being created right now (handed over from the hub) may not be visible to
  // this read yet only in theory: the insert happens before the id is ever sent.
  if (!thread) notFound();
  const hub = workspacePath(ctx.workspace.slug, "ai");
  return (
    <>
      <PageChrome
        breadcrumbs={[
          { id: "ai", title: "Easel Agent", href: hub },
          { id: thread.id, title: thread.title || "New chat", href: `${hub}/chat/${thread.id}` },
        ]}
        meta={null}
      />
      <AgentChatPage threadId={thread.id} />
    </>
  );
}
