import type { ChatHubEvent, ChatRoomEvent } from "@/lib/chat/types";
import { localGet, localSet } from "../cache/local";
import { env, waitUntil } from "../cf";
import { roomListeners } from "../collab/publish";
import { all } from "../db/client";

/**
 * Live delivery, built to cost nothing while nobody is there to see it (docs/chat.md):
 *
 * - A room's `ChatRoom` object is only ever connected to by browsers that can see someone else
 *   in the same room (workspace presence says so), and it records itself in `room_occupancy`
 *   (`chat:<roomId>`) while it has sockets. A write reads that row through a short isolate cache
 *   and publishes only when it is there, so a room with one reader never wakes anything.
 * - The workspace's `ChatHub` object holds the unread streams (hibernatable WebSockets). Browsers only open one when
 *   presence shows at least one other person online, and the hub records each member with a
 *   stream in `chat_live`. A write tells only members in that list, and nobody at all when fewer
 *   than two people are live.
 */

export const roomChannel = (roomId: string) => `chat:${roomId}`;

export function chatRoomStub(roomId: string): DurableObjectStub | null {
  const ns = env().CHAT_ROOM;
  return ns ? ns.get(ns.idFromName(roomChannel(roomId))) : null;
}

export function chatHubStub(workspaceId: string): DurableObjectStub | null {
  const ns = env().CHAT_HUB;
  return ns ? ns.get(ns.idFromName(`ws:${workspaceId}`)) : null;
}

/** Members with an unread stream open in this workspace, cached in the isolate for a few seconds. */
export async function liveMembers(workspaceId: string): Promise<Set<string>> {
  const key = `chat-live:${workspaceId}`;
  const cached = localGet<string[]>(key);
  if (cached) return new Set(cached);
  const rows = await all<{ user_id: string }>(
    "SELECT user_id FROM chat_live WHERE workspace_id = ? LIMIT 500",
    [workspaceId],
  );
  const ids = rows.map((r) => r.user_id);
  localSet(key, ids, ids.length > 1 ? 10_000 : 3_000);
  return new Set(ids);
}

/** Sends an event to everyone connected to a room's object, if anyone is. Never throws. */
export async function publishToRoom(roomId: string, event: ChatRoomEvent): Promise<void> {
  try {
    const stub = chatRoomStub(roomId);
    if (!stub) return;
    const listeners = await roomListeners(roomChannel(roomId));
    if (!listeners.ws) return;
    const res = await stub.fetch(`https://chat-room/publish?room=${roomId}`, {
      method: "POST",
      body: JSON.stringify(event),
      headers: { "content-type": "application/json" },
    });
    const { delivered } = (await res.json().catch(() => ({}))) as { delivered?: number };
    // The object found nobody (and cleared its row): don't ask again for a few seconds.
    if (!delivered) localSet(`room-occ:${roomChannel(roomId)}`, { ...listeners, ws: false }, 3_000);
  } catch (e) {
    console.error("chat room publish failed", roomId, (e as Error)?.message);
  }
}

/**
 * Tells members who are live (and not the writer) that a room has something new. Members are
 * split by whether it pings them, so each gets one event. Never throws.
 */
export async function publishUnread(input: {
  workspaceId: string;
  writerId: string | null;
  members: string[];
  pings: Set<string>;
  event: Omit<Extract<ChatHubEvent, { t: "unread" }>, "ping">;
}): Promise<void> {
  try {
    const stub = chatHubStub(input.workspaceId);
    if (!stub) return;
    const live = await liveMembers(input.workspaceId);
    // Nobody listening: there is nobody to tell. (A writer without sockets polls and never has
    // a stream, so one live reader is enough.)
    if (!live.size) return;
    const targets = input.members.filter((id) => id !== input.writerId && live.has(id));
    if (!targets.length) return;
    const pinged = targets.filter((id) => input.pings.has(id));
    const quiet = targets.filter((id) => !input.pings.has(id));
    const { from, preview, ...base } = input.event;
    const deliveries: { users: string[]; event: ChatHubEvent }[] = [];
    if (pinged.length)
      deliveries.push({ users: pinged, event: { ...base, ping: true, from, preview } });
    if (quiet.length) deliveries.push({ users: quiet, event: { ...base, ping: false } });
    await stub.fetch(`https://chat-hub/publish?ws=${input.workspaceId}`, {
      method: "POST",
      body: JSON.stringify({ deliveries }),
      headers: { "content-type": "application/json" },
    });
  } catch (e) {
    console.error("chat unread publish failed", (e as Error)?.message);
  }
}

/** Tells live members to refetch their room list (added to a room, a room renamed…). */
export async function publishRoomsChanged(workspaceId: string, users: string[]): Promise<void> {
  try {
    const stub = chatHubStub(workspaceId);
    if (!stub || !users.length) return;
    const live = await liveMembers(workspaceId);
    if (!live.size) return;
    const targets = users.filter((id) => live.has(id));
    if (!targets.length) return;
    await stub.fetch(`https://chat-hub/publish?ws=${workspaceId}`, {
      method: "POST",
      body: JSON.stringify({ deliveries: [{ users: targets, event: { t: "rooms" } }] }),
      headers: { "content-type": "application/json" },
    });
  } catch (e) {
    console.error("chat rooms publish failed", (e as Error)?.message);
  }
}

/** Tells a live member it is their move in a chess game. Never throws. */
export async function publishTurn(
  workspaceId: string,
  userId: string,
  event: Extract<ChatHubEvent, { t: "turn" }>,
): Promise<void> {
  try {
    const stub = chatHubStub(workspaceId);
    if (!stub) return;
    const live = await liveMembers(workspaceId);
    if (!live.has(userId)) return;
    await stub.fetch(`https://chat-hub/publish?ws=${workspaceId}`, {
      method: "POST",
      body: JSON.stringify({ deliveries: [{ users: [userId], event }] }),
      headers: { "content-type": "application/json" },
    });
  } catch (e) {
    console.error("chat turn publish failed", (e as Error)?.message);
  }
}

/** Closes someone's sockets on a room they can no longer read. Never throws. */
export async function kickFromRoom(roomId: string, userIds: string[]): Promise<void> {
  try {
    const stub = chatRoomStub(roomId);
    if (!stub || !userIds.length) return;
    const listeners = await roomListeners(roomChannel(roomId));
    if (!listeners.ws) return;
    for (const userId of userIds)
      await stub.fetch("https://chat-room/kick", {
        method: "POST",
        body: JSON.stringify({ userId }),
        headers: { "content-type": "application/json" },
      });
  } catch (e) {
    console.error("chat room kick failed", roomId, (e as Error)?.message);
  }
}

/** Runs after the response, so a slow relay never holds up a send. */
export const later = (work: Promise<unknown>) => waitUntil(work.then(() => undefined));
