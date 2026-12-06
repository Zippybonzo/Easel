import { badRequest, rateLimited } from "@/lib/errors";
import { requireAi, requireBuilder } from "@/server/ai/config";
import {
  CREDENTIAL_MOVES,
  getConnectionForEdit,
  probeConnection,
  sameServer,
  targetOf,
  testInputSchema,
} from "@/server/ai/connections/store";
import { validateMcpUrl } from "@/server/ai/mcp/client";
import { json, parseBody, route } from "@/server/api/handler";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/**
 * "Test connection" before anything is saved: connects with what the person typed and lists the
 * tools. Nothing is stored. The credential in the body is used once and discarded.
 */
export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "connectors");
  if (ctx.role === "guest") requireBuilder(ai);
  const input = await parseBody(request, testInputSchema);
  if (!(await rateLimit(`conn-test:${ctx.user.id}`, 20, 60)).ok)
    throw rateLimited("Slow down a moment");
  const url = validateMcpUrl(input.url).href;
  // Testing an edit to a saved connection without retyping its credential.
  let secret = input.token || null;
  if (!secret && input.connectionId) {
    const saved = await getConnectionForEdit(ctx, input.connectionId, ai);
    // The saved credential is only ever sent to the server it was saved for.
    if (!sameServer(saved.url, url)) throw badRequest(CREDENTIAL_MOVES);
    secret = (await targetOf(saved)).secret;
  }
  const result = await probeConnection(
    {
      kind: input.kind,
      url,
      secret,
      authHeader: input.authHeader,
      authScheme: input.authScheme,
      tool: input.tool,
    },
    request.signal,
  );
  return json(
    result.ok
      ? {
          ok: true,
          serverName: result.serverName,
          tools: result.tools.map((t) => ({
            name: t.name,
            description: t.description,
            readOnly: !!t.readOnly,
          })),
        }
      : { ok: false, message: result.message },
  );
});
