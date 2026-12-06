import { notFound, rateLimited } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { clientIp, errorResponse, json } from "@/server/api/handler";
import { dispatchRun } from "@/server/bases/automations/dispatch";
import { getAutomation } from "@/server/bases/automations/store";
import { payloadTooLarge } from "@/server/bases/limits";
import { getBaseById, openBase } from "@/server/bases/registry";
import { first } from "@/server/db/client";
import { rateLimit } from "@/server/rate-limit";
import { getWorkspaceById, isUsable } from "@/server/tenancy/workspaces";

const MAX_BODY = 64 * 1024;

/**
 * Incoming webhook for an automation. Public by design: the unguessable token is the
 * credential, so there is no origin check, but it is rate-limited and size-capped.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params;
    if (!/^wh_[0-9a-f]{48}$/.test(token)) throw notFound();
    const ip = (await clientIp()) ?? "unknown";
    if (!(await rateLimit(`base-hook:${token}`, 60, 60, { durable: true })).ok) throw rateLimited();
    if (!(await rateLimit(`base-hook-ip:${ip}`, 120, 60, { durable: true })).ok)
      throw rateLimited();
    const row = await first<{ base_id: string; target_id: string; workspace_id: string }>(
      "SELECT base_id, target_id, workspace_id FROM base_tokens WHERE token = ? AND kind = 'webhook'",
      [token],
    );
    if (!row) throw notFound();
    const base = await getBaseById(row.base_id);
    const ws = base ? await getWorkspaceById(base.workspaceId) : null;
    if (!base || base.deletedAt || base.workspaceId !== row.workspace_id || !ws || !isUsable(ws))
      throw notFound();
    if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) throw payloadTooLarge();
    const text = (await request.text()).slice(0, MAX_BODY + 1);
    if (text.length > MAX_BODY) throw payloadTooLarge();
    let body: unknown = text;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {}
    const open = await openBase(base, "manage", null);
    const automation = await getAutomation(open, row.target_id);
    if (!automation.enabled) return json({ ok: false, reason: "disabled" }, { status: 409 });
    const url = new URL(request.url);
    await dispatchRun({
      baseId: base.id,
      automationId: automation.id,
      trigger: {
        kind: "webhook",
        body,
        query: Object.fromEntries([...url.searchParams].slice(0, 30)),
        receivedAt: nowIso(),
      },
      depth: 0,
    });
    return json({ ok: true }, { status: 202 });
  } catch (error) {
    return errorResponse(error);
  }
}
