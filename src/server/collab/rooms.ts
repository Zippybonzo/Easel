import type { SessionUser } from "../auth/session";

export type RoomRef = { kind: "db" | "base"; id: string };

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** `db:<databaseId>` or `base:<baseId>`; anything else is not a room. */
export function parseRoomId(roomId: string): RoomRef | null {
  const colon = roomId.indexOf(":");
  if (colon < 0) return null;
  const kind = roomId.slice(0, colon);
  const id = roomId.slice(colon + 1);
  if ((kind !== "db" && kind !== "base") || !ULID.test(id)) return null;
  return { kind, id };
}

export type RoomAdmission =
  | { ok: true; room: RoomRef; workspaceId: string; readOnly: boolean }
  | { ok: false; status: 404 };

const REFUSED: RoomAdmission = { ok: false, status: 404 };

/**
 * Who may join a room. Both kinds are pages (a base's id is its page id), so both need view
 * permission on that page through the existing page permission helpers. Read-only viewers may
 * join: presence is not a write.
 */
export async function admitRoom(
  user: Pick<SessionUser, "id"> | null,
  roomId: string,
): Promise<RoomAdmission> {
  const room = parseRoomId(roomId);
  if (!user || !room) return REFUSED;
  const { admitPageSocket } = await import("../ws");
  const admission = await admitPageSocket(user, room.id);
  if (!admission.ok) return REFUSED;
  return { ok: true, room, workspaceId: admission.workspaceId, readOnly: admission.readOnly };
}
