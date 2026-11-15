import { env } from "../cf";
import { first } from "../db/client";

export function pageDocStub(pageId: string): DurableObjectStub {
  const ns = env().PAGE_DOC;
  return ns.get(ns.idFromName(pageId));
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
