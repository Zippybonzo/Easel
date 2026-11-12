import { badRequest, notFound } from "@/lib/errors";
import { hmacHex } from "@/lib/hash";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, desc, eq } from "drizzle-orm";
import { localCached, localDelete } from "../cache/local";
import { env } from "../cf";
import { all, db, first } from "../db/client";
import { type WebhookEvent, webhookEvents, workspaceWebhooks } from "../db/schema";
import { enqueue } from "../queue/producer";
import { assertPublicHttpUrl } from "../safe-fetch";

export const MAX_WEBHOOKS = 10;
const ACTIVE_KEY = "webhooks:active-workspaces";
const ACTIVE_TTL_MS = 30_000;
const TIMEOUT_MS = 8000;

export type WebhookRow = typeof workspaceWebhooks.$inferSelect;

export type WebhookDTO = {
  id: string;
  name: string;
  url: string;
  events: WebhookEvent[];
  enabled: boolean;
  secretHint: string;
  createdAt: string;
  lastDeliveryAt: string | null;
  lastStatus: number | null;
  lastError: string | null;
  lastEvent: string | null;
  failureCount: number;
};

export const toWebhookDTO = (row: WebhookRow): WebhookDTO => ({
  id: row.id,
  name: row.name,
  url: row.url,
  events: (row.eventsJson ?? []).filter((e) => webhookEvents.includes(e)),
  enabled: !!row.enabled,
  secretHint: `${row.secret.slice(0, 10)}…`,
  createdAt: row.createdAt,
  lastDeliveryAt: row.lastDeliveryAt,
  lastStatus: row.lastStatus,
  lastError: row.lastError,
  lastEvent: row.lastEvent,
  failureCount: row.failureCount,
});

export const newWebhookSecret = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return `whsec_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
};

/** `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`, the same shape Stripe uses. */
export async function signWebhook(secret: string, timestamp: number, body: string) {
  return `t=${timestamp},v1=${await hmacHex(secret, `${timestamp}.${body}`)}`;
}

export async function verifyWebhookSignature(
  secret: string,
  header: string,
  body: string,
  now = Math.floor(Date.now() / 1000),
  toleranceSeconds = 300,
): Promise<boolean> {
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=") as [string, string]));
  const t = Number(parts.t);
  if (!Number.isFinite(t) || Math.abs(now - t) > toleranceSeconds || !parts.v1) return false;
  return (await signWebhook(secret, t, body)) === `t=${t},v1=${parts.v1}`;
}

/** Which webhook event an activity entry becomes, or null when it does not map to one. */
export function webhookEventForActivity(
  kind: string,
  page: { isRow: boolean } | null,
): WebhookEvent | null {
  if (kind === "comment.created") return "comment.created";
  if (!page || page.isRow) return null;
  switch (kind) {
    case "page.created":
      return "page.created";
    case "page.renamed":
    case "page.icon_changed":
    case "page.cover_changed":
    case "page.moved":
    case "page.restored":
    case "page.locked":
      return "page.updated";
    case "page.archived":
    case "page.deleted":
      return "page.deleted";
    default:
      return null;
  }
}

export async function listWebhooks(workspaceId: string): Promise<WebhookRow[]> {
  return db()
    .select()
    .from(workspaceWebhooks)
    .where(eq(workspaceWebhooks.workspaceId, workspaceId))
    .orderBy(desc(workspaceWebhooks.createdAt));
}

export async function getWebhook(workspaceId: string, id: string): Promise<WebhookRow> {
  const row = await db().query.workspaceWebhooks.findFirst({
    where: and(eq(workspaceWebhooks.workspaceId, workspaceId), eq(workspaceWebhooks.id, id)),
  });
  if (!row) throw notFound("Webhook not found");
  return row;
}

const cleanEvents = (events: string[]): WebhookEvent[] => {
  const out = [...new Set(events)].filter((e): e is WebhookEvent =>
    webhookEvents.includes(e as WebhookEvent),
  );
  if (!out.length) throw badRequest("Pick at least one event");
  return out;
};

export function validateWebhookUrl(raw: string): string {
  const url = assertPublicHttpUrl(raw.trim());
  if (url.protocol !== "https:" && env().E2E_TEST_MODE !== "1")
    throw badRequest("Webhook URLs must use https");
  return url.href;
}

export async function createWebhook(input: {
  workspaceId: string;
  actorId: string;
  name: string;
  url: string;
  events: string[];
}): Promise<{ row: WebhookRow; secret: string }> {
  const count = await first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM workspace_webhooks WHERE workspace_id = ?",
    [input.workspaceId],
  );
  if ((count?.n ?? 0) >= MAX_WEBHOOKS)
    throw badRequest(`A workspace can have up to ${MAX_WEBHOOKS} webhooks`);
  const now = nowIso();
  const secret = newWebhookSecret();
  const row: WebhookRow = {
    id: newId(),
    workspaceId: input.workspaceId,
    name: input.name.trim() || "Webhook",
    url: validateWebhookUrl(input.url),
    secret,
    eventsJson: cleanEvents(input.events),
    enabled: 1,
    createdBy: input.actorId,
    lastDeliveryAt: null,
    lastStatus: null,
    lastError: null,
    lastEvent: null,
    failureCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  await db().insert(workspaceWebhooks).values(row);
  localDelete(ACTIVE_KEY);
  return { row, secret };
}

export async function updateWebhook(
  workspaceId: string,
  id: string,
  patch: {
    name?: string;
    url?: string;
    events?: string[];
    enabled?: boolean;
    rollSecret?: boolean;
  },
): Promise<{ row: WebhookRow; secret?: string }> {
  await getWebhook(workspaceId, id);
  const set: Partial<WebhookRow> = { updatedAt: nowIso() };
  if (patch.name !== undefined) set.name = patch.name.trim() || "Webhook";
  if (patch.url !== undefined) set.url = validateWebhookUrl(patch.url);
  if (patch.events !== undefined) set.eventsJson = cleanEvents(patch.events);
  if (patch.enabled !== undefined) {
    set.enabled = patch.enabled ? 1 : 0;
    if (patch.enabled) set.failureCount = 0;
  }
  const secret = patch.rollSecret ? newWebhookSecret() : undefined;
  if (secret) set.secret = secret;
  await db()
    .update(workspaceWebhooks)
    .set(set)
    .where(and(eq(workspaceWebhooks.workspaceId, workspaceId), eq(workspaceWebhooks.id, id)));
  localDelete(ACTIVE_KEY);
  return { row: await getWebhook(workspaceId, id), secret };
}

export async function deleteWebhook(workspaceId: string, id: string): Promise<void> {
  await getWebhook(workspaceId, id);
  await db()
    .delete(workspaceWebhooks)
    .where(and(eq(workspaceWebhooks.workspaceId, workspaceId), eq(workspaceWebhooks.id, id)));
  localDelete(ACTIVE_KEY);
}

const workspacesWithWebhooks = () =>
  localCached(ACTIVE_KEY, ACTIVE_TTL_MS, async () => {
    const rows = await all<{ workspace_id: string }>(
      "SELECT DISTINCT workspace_id FROM workspace_webhooks WHERE enabled = 1",
    );
    return rows.map((r) => r.workspace_id);
  });

export async function dispatchWebhookEvent(input: {
  workspaceId: string;
  event: WebhookEvent;
  data: Record<string, unknown>;
}): Promise<number> {
  if (!(await workspacesWithWebhooks()).includes(input.workspaceId)) return 0;
  const hooks = (await listWebhooks(input.workspaceId)).filter(
    (h) => h.enabled && (h.eventsJson ?? []).includes(input.event),
  );
  const occurredAt = nowIso();
  for (const hook of hooks)
    await enqueue({
      type: "webhook_deliver",
      webhookId: hook.id,
      workspaceId: input.workspaceId,
      event: input.event,
      deliveryId: newId(),
      occurredAt,
      data: input.data,
    });
  return hooks.length;
}

type PageFacts = {
  id: string;
  workspace_id: string | null;
  title: string;
  database_id: string | null;
  parent_type: string;
  parent_id: string | null;
  teamspace_id: string | null;
  teamspace_access: string | null;
};

const pageFacts = (pageId: string) =>
  first<PageFacts>(
    `SELECT p.id, p.workspace_id, p.title, p.database_id, p.parent_type, p.parent_id, p.teamspace_id,
            t.access AS teamspace_access
     FROM pages p LEFT JOIN teamspaces t ON t.id = p.teamspace_id
     WHERE p.id = ?`,
    [pageId],
  );

/** Only pages in open or closed teamspaces are sent out; private pages never leave the workspace. */
const shareable = (page: PageFacts | null): page is PageFacts =>
  !!page?.workspace_id && !!page.teamspace_id && page.teamspace_access !== "private";

const pageUrl = (page: PageFacts) => `${env().APP_URL?.replace(/\/$/, "") ?? ""}/${page.id}`;

export async function webhookFromActivity(input: {
  kind: string;
  actorId: string | null;
  workspaceId?: string | null;
  pageId?: string | null;
  payload?: Record<string, unknown>;
}): Promise<void> {
  try {
    if (!input.pageId) return;
    if (!input.kind.startsWith("page.") && input.kind !== "comment.created") return;
    const active = await workspacesWithWebhooks();
    if (!active.length) return;
    if (input.workspaceId && !active.includes(input.workspaceId)) return;
    const page = await pageFacts(input.pageId);
    if (!shareable(page) || !active.includes(page.workspace_id!)) return;
    const event = webhookEventForActivity(input.kind, { isRow: !!page.database_id });
    if (!event) return;
    const base = {
      page: { id: page.id, title: page.title, url: pageUrl(page), teamspaceId: page.teamspace_id },
      actor: input.actorId ? { id: input.actorId } : null,
    };
    const data =
      event === "comment.created"
        ? {
            ...base,
            comment: {
              id: input.payload?.commentId ?? null,
              threadId: input.payload?.threadId ?? null,
              text: input.payload?.snippet ?? "",
            },
          }
        : { ...base, change: input.kind };
    await dispatchWebhookEvent({ workspaceId: page.workspace_id!, event, data });
  } catch (error) {
    console.error("webhook dispatch failed", error);
  }
}

export async function webhookFromRow(input: {
  databaseId: string;
  pageId: string;
  event: "page_added" | "property_edited";
  propertyIds?: string[];
  actorId: string | null;
}): Promise<void> {
  try {
    if (!(await workspacesWithWebhooks()).length) return;
    const page = await pageFacts(input.pageId);
    if (!shareable(page)) return;
    await dispatchWebhookEvent({
      workspaceId: page.workspace_id!,
      event: input.event === "page_added" ? "row.created" : "row.updated",
      data: {
        row: { id: page.id, title: page.title, url: pageUrl(page) },
        database: { id: input.databaseId },
        properties: input.propertyIds ?? [],
        actor: input.actorId ? { id: input.actorId } : null,
      },
    });
  } catch (error) {
    console.error("webhook dispatch failed", error);
  }
}

export type DeliveryResult = { ok: boolean; status: number | null; error: string | null };

export async function deliverWebhook(
  hook: WebhookRow,
  delivery: {
    id: string;
    event: WebhookEvent | "ping";
    occurredAt: string;
    workspaceId: string;
    data: Record<string, unknown>;
  },
): Promise<DeliveryResult> {
  const body = JSON.stringify({
    id: delivery.id,
    type: delivery.event,
    createdAt: delivery.occurredAt,
    workspaceId: delivery.workspaceId,
    data: delivery.data,
  });
  const timestamp = Math.floor(Date.now() / 1000);
  let result: DeliveryResult;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const url = assertPublicHttpUrl(hook.url);
    const res = await fetch(url.href, {
      method: "POST",
      redirect: "manual",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        "user-agent": "Easel-Webhooks/1.0",
        "x-easel-event": delivery.event,
        "x-easel-delivery": delivery.id,
        "x-easel-signature": await signWebhook(hook.secret, timestamp, body),
      },
      body,
    });
    await res.body?.cancel().catch(() => {});
    result = res.ok
      ? { ok: true, status: res.status, error: null }
      : { ok: false, status: res.status, error: `Responded with ${res.status}` };
  } catch (error) {
    result = {
      ok: false,
      status: null,
      error:
        error instanceof Error && error.name === "AbortError"
          ? "Timed out after 8 seconds"
          : error instanceof Error
            ? error.message.slice(0, 200)
            : "Could not connect",
    };
  } finally {
    clearTimeout(timer);
  }
  await db()
    .update(workspaceWebhooks)
    .set({
      lastDeliveryAt: nowIso(),
      lastStatus: result.status,
      lastError: result.error,
      lastEvent: delivery.event,
      failureCount: result.ok ? 0 : hook.failureCount + 1,
    })
    .where(eq(workspaceWebhooks.id, hook.id));
  return result;
}

export async function handleWebhookJob(job: {
  webhookId: string;
  workspaceId: string;
  event: WebhookEvent;
  deliveryId: string;
  occurredAt: string;
  data: Record<string, unknown>;
}): Promise<void> {
  const hook = await db().query.workspaceWebhooks.findFirst({
    where: and(
      eq(workspaceWebhooks.id, job.webhookId),
      eq(workspaceWebhooks.workspaceId, job.workspaceId),
    ),
  });
  if (!hook?.enabled) return;
  await deliverWebhook(hook, {
    id: job.deliveryId,
    event: job.event,
    occurredAt: job.occurredAt,
    workspaceId: job.workspaceId,
    data: job.data,
  });
}
