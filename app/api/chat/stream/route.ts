import { notFound } from "@/lib/errors";
import { errorResponse } from "@/server/api/handler";
import { requireChat } from "@/server/chat/context";
import { openUnreadStream } from "@/server/chat/realtime";

export const dynamic = "force-dynamic";

/**
 * Server-sent events: "something new in a room" for this member. Browsers open it only while
 * someone else is online in the workspace (src/ui/chat/store.tsx).
 */
export async function GET(request: Request) {
  try {
    const ws = new URL(request.url).searchParams.get("ws");
    const ctx = await requireChat({ workspaceId: ws });
    const response = openUnreadStream(ctx.workspaceId, ctx.user.id, request.signal);
    if (!response) throw notFound("Live updates aren’t set up on this server");
    return await response;
  } catch (e) {
    return errorResponse(e);
  }
}
