import type { RoomDelta } from "@/collab/room";
import { localGet, localSet } from "../cache/local";
import { env, waitUntil } from "../cf";
import { first } from "../db/client";
import { roomStub } from "../durable-objects/client";

export type RoomDeltaInput = Omit<RoomDelta, "seq">;

export const OCCUPIED_TTL_MS = 30_000;
export const EMPTY_TTL_MS = 3_000;

/**
 * Is anyone connected to this room? Read from `room_occupancy`, which the room's Durable
 * Object maintains on its first join and last leave, so asking never wakes the object. The
 * answer is cached in the isolate: "occupied" for 30s, "empty" for 3s (a client that joins an
 * empty room loads its data after its socket is registered, and refetches once if it loaded
 * first, so a few stale seconds cost nothing).
 */
export async function isRoomOccupied(roomId: string): Promise<boolean> {
  const key = `room-occ:${roomId}`;
  const cached = localGet<boolean>(key);
  if (cached !== undefined) return cached;
  const row = await first<{ room_id: string }>(
    "SELECT room_id FROM room_occupancy WHERE room_id = ?",
    [roomId],
  );
  const occupied = !!row;
  localSet(key, occupied, occupied ? OCCUPIED_TTL_MS : EMPTY_TTL_MS);
  return occupied;
}

/**
 * Publish committed changes to everyone in a room. Call it after the write has committed.
 * Costs one cached D1 read when the room is empty and no Durable Object call at all; when it
 * is occupied the object is resident anyway. The object stamps each delta's `seq` and relays
 * it as a server-authored message; clients never trust deltas from each other. Accepts an
 * array so an automation that writes 50 records makes one occupancy read and one object call.
 * Safe inside `waitUntil`; it never throws.
 */
export async function publishRoomDelta(
  roomId: string,
  delta: RoomDeltaInput | RoomDeltaInput[],
): Promise<void> {
  try {
    if (!env().PAGE_DOC) return;
    const deltas = Array.isArray(delta) ? delta : [delta];
    if (!deltas.length || !(await isRoomOccupied(roomId))) return;
    const res = await roomStub(roomId).fetch(
      `https://do/room-publish?room=${encodeURIComponent(roomId)}`,
      {
        method: "POST",
        body: JSON.stringify({ deltas }),
        headers: { "content-type": "application/json" },
      },
    );
    const { delivered } = (await res.json()) as { delivered?: number };
    if (!delivered) localSet(`room-occ:${roomId}`, false, EMPTY_TTL_MS);
  } catch (e) {
    console.error("room delta could not be published", roomId, e);
  }
}

/** Reads `x-easel-room: <roomId>:<clientId>,...` (set by the shared-room client). */
export function writerClientId(
  headers: Headers | null | undefined,
  roomId: string,
): number | undefined {
  const raw = headers?.get("x-easel-room");
  if (!raw) return undefined;
  for (const part of raw.split(",")) {
    const at = part.lastIndexOf(":");
    if (part.slice(0, at) !== roomId) continue;
    const clientId = Number(part.slice(at + 1));
    return Number.isFinite(clientId) ? clientId : undefined;
  }
  return undefined;
}

async function ambientClientId(roomId: string): Promise<number | undefined> {
  try {
    const { headers } = await import("next/headers");
    return writerClientId(await headers(), roomId);
  } catch {
    return undefined;
  }
}

/**
 * Publish a database delta after a write committed, from anywhere: a route, an automation,
 * a form, an import or the queue. If a UI request is being served its author's client id is
 * attached so that client can drop the echo. Runs in the background and never throws.
 */
type DeltaBody = Omit<RoomDeltaInput, "actor" | "scope">;

export function publishDatabaseDelta(
  actorId: string | null,
  databaseId: string,
  delta: DeltaBody | DeltaBody[] | (() => Promise<DeltaBody | DeltaBody[] | null>),
): void {
  waitUntil(sendDatabaseDelta(actorId, databaseId, delta));
}

/**
 * The same, awaited: for a queue job that publishes as it goes and must not finish (and let
 * its isolate go) before the last update has left. Never throws.
 */
export async function sendDatabaseDelta(
  actorId: string | null,
  databaseId: string,
  delta: DeltaBody | DeltaBody[] | (() => Promise<DeltaBody | DeltaBody[] | null>),
): Promise<void> {
  const roomId = `db:${databaseId}`;
  try {
    // Cheap and cached; checking first avoids even touching request headers when empty,
    // and a lazy body (one that needs a query to build) is never built for an empty room.
    if (!(await isRoomOccupied(roomId).catch(() => false))) return;
    const clientId = await ambientClientId(roomId);
    const actor = actorId || clientId !== undefined ? { userId: actorId ?? "", clientId } : null;
    const built = typeof delta === "function" ? await delta() : delta;
    if (!built) return;
    const list = await withoutHiddenRows(Array.isArray(built) ? built : [built]);
    await publishRoomDelta(
      roomId,
      list.map((d) => ({ ...d, scope: databaseId, actor })),
    );
  } catch {}
}

/**
 * A row restricted to the people added to it isn't sent to the whole room with its values:
 * the delta becomes a `resync`, and each person refetches what they may see.
 */
async function withoutHiddenRows(list: DeltaBody[]): Promise<DeltaBody[]> {
  const ids = [
    ...new Set(
      list.flatMap((d) => (d.kind === "upsert" ? (d.records ?? []).map((r) => r.id) : [])),
    ),
  ];
  if (!ids.length) return list;
  const hidden = await first<{ ok: number }>(
    "SELECT 1 AS ok FROM page_shares WHERE subject_type = 'restricted' AND inherited = 0 AND role = 'none' AND page_id IN (SELECT value FROM json_each(?)) LIMIT 1",
    [JSON.stringify(ids)],
  );
  if (!hidden) return list;
  return [...list.filter((d) => d.kind !== "upsert"), { kind: "resync" }];
}

/** Above this many rows a bulk write sends one `resync` instead of the rows. */
export const MAX_DELTA_ROWS = 200;
