import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { admitChatRoom } from "@/server/chat/access";
import { presenceStub } from "@/server/durable-objects/client";
import { activeRoleIn } from "@/server/permissions/targets";
import { admitPageSocket } from "@/server/ws";
import { z } from "zod";

/**
 * Records which page a presence socket is on, after checking the caller can open it.
 * The presence object never trusts a page id sent over its own socket, so nobody can
 * appear on (or learn who is on) a page they cannot open.
 */
export const POST = route(async (request) => {
  const { user } = await requireAuthContext();
  const body = await parseBody(
    request,
    z.object({
      ws: z.string().min(1).max(40),
      connId: z.string().min(1).max(64),
      // A page, or an Easel Chat room as `chat:<roomId>`.
      pageId: z
        .string()
        .regex(/^(chat:)?[0-9A-HJKMNP-TV-Z]{26}$/)
        .nullable(),
    }),
  );
  const access = await activeRoleIn(user, body.ws);
  if (!access || access.role === "guest") return json({ ok: false });
  let pageId: string | null = null;
  if (body.pageId?.startsWith("chat:")) {
    const admitted = await admitChatRoom(user, body.pageId.slice(5));
    if (admitted && admitted.workspaceId === body.ws) pageId = body.pageId;
  } else if (body.pageId) {
    const admission = await admitPageSocket(user, body.pageId);
    if (admission.ok && admission.workspaceId === body.ws) pageId = body.pageId;
  }
  await presenceStub(body.ws).fetch("https://do/navigate", {
    method: "POST",
    body: JSON.stringify({ connId: body.connId, userId: user.id, pageId }),
    headers: { "content-type": "application/json" },
  });
  return json({ ok: true, pageId });
});
