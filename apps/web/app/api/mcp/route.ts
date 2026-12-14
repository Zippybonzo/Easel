import { badRequest, rateLimited } from "@/lib/errors";
import { handleMcpMessage } from "@/server/ai/api/mcp-server";
import { requireAi } from "@/server/ai/config";
import { checkOrigin, errorResponse } from "@/server/api/handler";
import { requireFeature } from "@/server/plans";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/**
 * The MCP endpoint: `POST /api/mcp` with `Authorization: Bearer easel_…`.
 *
 * Not wrapped in `route()`: that helper refuses every non-GET from a read-only token, and MCP
 * sends reads as POSTs too. The token's scopes are applied per tool instead (see mcp-server.ts).
 */

const MAX_BODY = 256 * 1024;
const MAX_BATCH = 20;
const VERSION = "1.0.0";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });

export async function POST(request: Request): Promise<Response> {
  try {
    await checkOrigin();
    let ctx: Awaited<ReturnType<typeof requireWorkspaceContext>>;
    try {
      ctx = await requireWorkspaceContext();
    } catch (error) {
      const res = errorResponse(error);
      // Tells an MCP client this is a token problem rather than a broken server.
      if (res.status === 401) res.headers.set("www-authenticate", 'Bearer realm="Easel"');
      return res;
    }
    if (ctx.user.inspect) throw badRequest("Inspect mode is read-only");
    await requireFeature(ctx.workspace, "api_access");
    const ai = await requireAi(ctx, "api");

    const limit = await rateLimit(`mcp:${ctx.user.id}`, 240, 60);
    if (!limit.ok) throw rateLimited("Too many requests. Slow down a little.");

    const raw = await request.text();
    if (raw.length > MAX_BODY) throw badRequest("Request too large");
    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      return json(
        { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
        400,
      );
    }
    const caller = {
      ai,
      actor: { user: ctx.user, role: ctx.role },
      scopes: ctx.scopes,
      appVersion: VERSION,
    };
    if (Array.isArray(payload)) {
      if (!payload.length || payload.length > MAX_BATCH)
        throw badRequest(`A batch holds between 1 and ${MAX_BATCH} messages`);
      // In order: a batch that creates a page and then writes to it must not race itself.
      const replies = [];
      for (const message of payload) {
        const reply = await handleMcpMessage(caller, message, request.signal);
        if (reply) replies.push(reply);
      }
      return replies.length ? json(replies) : new Response(null, { status: 202 });
    }
    const reply = await handleMcpMessage(caller, payload as never, request.signal);
    return reply ? json(reply) : new Response(null, { status: 202 });
  } catch (error) {
    return errorResponse(error);
  }
}

/** No server-initiated stream is offered, which the transport allows a server to say with 405. */
export function GET(): Response {
  return new Response(null, { status: 405, headers: { allow: "POST" } });
}

export function DELETE(): Response {
  return new Response(null, { status: 405, headers: { allow: "POST" } });
}
