import { notFound } from "@/lib/errors";
import { errorResponse } from "@/server/api/handler";
import { requireMail } from "@/server/mail/context";
import { openMailStream } from "@/server/mail/stream";

export const dynamic = "force-dynamic";

/** Server-sent events: one line per thing that happened in this member's mail. */
export async function GET(request: Request) {
  try {
    const ws = new URL(request.url).searchParams.get("ws");
    const ctx = await requireMail({ workspaceId: ws });
    const response = openMailStream(ctx.workspaceId, ctx.userId, request.signal);
    if (!response) throw notFound("Live updates aren’t set up on this server");
    return response;
  } catch (e) {
    return errorResponse(e);
  }
}
