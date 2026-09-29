import { env } from "../cf";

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
  const res = await presenceStub(workspaceId).fetch(
    `https://do/state${pageId ? `?pageId=${pageId}` : ""}`,
  );
  return res.json();
}
