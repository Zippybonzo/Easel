import { newId } from "@/lib/ids";
import { HOOK_PREFIX, hashHookToken } from "@/server/ai/agents/store";
import { MAX_HOOK_BODY_BYTES } from "@/server/ai/agents/webhook";
import { type RouteContext, clientIp, json, route } from "@/server/api/handler";
import { all } from "@/server/db/client";
import { enqueue } from "@/server/queue/producer";
import { rateLimit } from "@/server/rate-limit";

const notFound = () =>
  json({ error: { code: "not_found", message: "Not found" } }, { status: 404 });

async function readCapped(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_HOOK_BODY_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_HOOK_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

/**
 * Starts a webhook-triggered agent. No sign-in: the token in the address is the credential, a
 * random string stored only as a hash. The JSON body is handed to the agent as data and the run
 * happens in the queue; this answers 202 straight away. A wrong token is a plain 404.
 */
export const POST = route(async (request, { params }: RouteContext<{ token: string }>) => {
  const { token } = await params;
  const ip = (await clientIp()) ?? "unknown";
  // Guessing is limited by address (shared counter, since this is a real security control).
  if (!(await rateLimit(`agent-hook-ip:${ip}`, 60, 60, { durable: true })).ok)
    return json({ error: { code: "rate_limited", message: "Too many requests" } }, { status: 429 });
  if (!token.startsWith(HOOK_PREFIX) || token.length > 80) return notFound();
  const hash = await hashHookToken(token);
  const rows = await all<{ id: string; workspace_id: string }>(
    "SELECT id, workspace_id FROM ai_agents WHERE webhook_token_hash = ? AND enabled = 1 AND archived = 0 LIMIT 1",
    [hash],
  );
  const agent = rows[0];
  if (!agent) return notFound();
  if (!(await rateLimit(`agent-hook:${agent.id}`, 30, 60)).ok)
    return json({ error: { code: "rate_limited", message: "Too many requests" } }, { status: 429 });

  const body = await readCapped(request);
  if (body === null)
    return json(
      { error: { code: "payload_too_large", message: "The body is limited to 64 KB" } },
      { status: 413 },
    );

  const idempotency = request.headers.get("idempotency-key")?.slice(0, 100);
  const runId = idempotency
    ? `webhook:${agent.id}:${idempotency}`
    : `webhook:${agent.id}:${newId()}`;
  await enqueue({
    type: "agent_run",
    agentId: agent.id,
    workspaceId: agent.workspace_id,
    source: "webhook",
    runKey: runId,
    payload: body,
  });
  return json({ accepted: true, runId }, { status: 202 });
});
