import { env } from "../cf";
import { first } from "../db/client";

export function pageDocStub(pageId: string): DurableObjectStub {
  const ns = env().PAGE_DOC;
  return ns.get(ns.idFromName(pageId));
}

/** The object that runs (and remembers the live events of) one conversation's agent reply. */
export function agentRunStub(threadId: string): DurableObjectStub | null {
  const ns = env().AGENT_RUN;
  return ns ? ns.get(ns.idFromName(`thread:${threadId}`)) : null;
}

export function presenceStub(workspaceId: string): DurableObjectStub {
  const ns = env().PRESENCE;
  return ns.get(ns.idFromName(`ws:${workspaceId}`));
}

export async function replaceDocument(
  pageId: string,
  blocks: any[],
  actorId: string | null = null,
): Promise<void> {
  await pageDocStub(pageId).fetch("https://do/replace", {
    method: "POST",
    body: JSON.stringify({ pageId, blocks, actorId }),
    headers: { "content-type": "application/json" },
  });
}

/**
 * Block edits applied to the live document by the page's Durable Object (see
 * `src/server/ai/agent/doc-ops.ts`), so they merge with anyone typing instead of replacing.
 */
export async function applyDocumentOps(
  pageId: string,
  ops: import("../ai/agent/doc-ops").BlockOp[],
  actorId: string | null,
  presence?: { id: string; name: string; color: string; agentId?: string | null } | null,
): Promise<import("../ai/agent/doc-ops").BlockOpsResult & { watching: boolean }> {
  const res = await pageDocStub(pageId).fetch("https://do/ops", {
    method: "POST",
    body: JSON.stringify({ pageId, ops, actorId, presence: presence ?? null }),
    headers: { "content-type": "application/json" },
  });
  if (!res.ok) throw new Error(`page document refused the edit (${res.status})`);
  const body = (await res.json()) as {
    applied?: number;
    missing?: string[];
    lastBlockId?: string | null;
    watching?: boolean;
  };
  return {
    applied: body.applied ?? 0,
    missing: body.missing ?? [],
    lastBlockId: body.lastBlockId ?? null,
    watching: !!body.watching,
  };
}

/** Removes an agent's cursor from a page (see `applyDocumentOps`' presence). */
export async function clearAgentPresence(pageId: string, id: string): Promise<void> {
  await pageDocStub(pageId).fetch("https://do/agent-presence", {
    method: "POST",
    body: JSON.stringify({ id }),
    headers: { "content-type": "application/json" },
  });
}

export async function broadcastToPage(
  pageId: string,
  event: string,
  payload?: unknown,
): Promise<void> {
  await pageDocStub(pageId).fetch("https://do/broadcast", {
    method: "POST",
    body: JSON.stringify({ event, payload }),
    headers: { "content-type": "application/json" },
  });
}

export async function setPageLock(pageId: string, locked: boolean): Promise<void> {
  await pageDocStub(pageId).fetch("https://do/lock", {
    method: "POST",
    body: JSON.stringify({ locked }),
    headers: { "content-type": "application/json" },
  });
}

export async function setPageArchived(pageId: string, archived: boolean): Promise<void> {
  await pageDocStub(pageId).fetch("https://do/archived", {
    method: "POST",
    body: JSON.stringify({ archived }),
    headers: { "content-type": "application/json" },
  });
}

/**
 * Asks the page's Durable Object whether the body was ever used, and if not, closes it to writes
 * (see `PageDocument.discardCheck`). Anything but a clear yes, including an object that cannot be
 * reached, is a no: an unproven body is never treated as empty.
 */
export async function discardCheck(
  pageId: string,
  creatorId: string,
): Promise<{ ok: boolean; reason?: string }> {
  try {
    const res = await pageDocStub(pageId).fetch("https://do/discard-check", {
      method: "POST",
      body: JSON.stringify({ pageId, creatorId }),
      headers: { "content-type": "application/json" },
    });
    if (!res.ok) return { ok: false, reason: "unavailable" };
    const answer = (await res.json()) as { ok?: unknown; reason?: unknown };
    return answer?.ok === true
      ? { ok: true }
      : { ok: false, reason: typeof answer?.reason === "string" ? answer.reason : "refused" };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

export async function forceSnapshot(pageId: string): Promise<void> {
  await pageDocStub(pageId).fetch(`https://do/snapshot?pageId=${pageId}`);
}

export async function presenceState(
  workspaceId: string,
  pageId?: string,
): Promise<{
  online: {
    userId: string;
    name: string;
    avatarUrl: string | null;
    color: string;
    pageId: string | null;
  }[];
  onPage: { userId: string; name: string; avatarUrl: string | null; color: string }[];
}> {
  const inWorkspace = pageId
    ? await first<{ id: string }>("SELECT id FROM pages WHERE id = ? AND workspace_id = ?", [
        pageId,
        workspaceId,
      ])
    : null;
  const res = await presenceStub(workspaceId).fetch(
    `https://do/state${inWorkspace ? `?pageId=${encodeURIComponent(inWorkspace.id)}` : ""}`,
  );
  return res.json();
}

/** Shared rooms reuse PageDocument as a relay; the id can never collide with a page id. */
export function roomStub(roomId: string): DurableObjectStub {
  return pageDocStub(`room:${roomId}`);
}

/** Tells every socket of a workspace that these pages changed. Content-free by design. */
export async function notifyWorkspacePages(
  workspaceId: string,
  change: { ids: string[]; parents: string[]; all?: boolean },
): Promise<void> {
  await presenceStub(workspaceId).fetch("https://do/changed", {
    method: "POST",
    body: JSON.stringify(change),
    headers: { "content-type": "application/json" },
  });
}
