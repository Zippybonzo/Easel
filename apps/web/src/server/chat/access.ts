import type { ChatMinRole, ChatTeamspaceLevel } from "@/lib/chat/types";
import { forbidden, notFound } from "@/lib/errors";
import type { SessionUser } from "../auth/session";
import { first } from "../db/client";
import type { WorkspaceRole } from "../db/schema";
import { activeRoleIn, resolveTeamspacePermission } from "../permissions/targets";
import { atLeast } from "../permissions/types";
import { roleAtLeast } from "../tenancy/membership";

/**
 * Who may see, join, write in and manage a room. Chat belongs to a workspace's members; guests
 * have none (like Mail). DMs and groups are their members' alone. Channels are public (anyone
 * who passes the gates can find, read and join them) or private (members only), and either
 * kind can be gated: a workspace role ("admins"), and access to a teamspace at a level. Gates
 * hold for members too, so taking someone out of a teamspace takes them out of its channels.
 */

export type ChatCtx = {
  user: SessionUser;
  workspaceId: string;
  role: WorkspaceRole;
};

export type RoomRow = {
  id: string;
  workspace_id: string;
  kind: "channel" | "group" | "dm";
  name: string | null;
  topic: string | null;
  icon: string | null;
  visibility: "public" | "private";
  min_role: ChatMinRole;
  teamspace_id: string | null;
  teamspace_level: ChatTeamspaceLevel | null;
  post_policy: "everyone" | "admins";
  dm_key: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  last_seq: number;
  last_message_at: string | null;
  category_id: string | null;
  background_json: string | null;
};

export type MemberRow = {
  role: "owner" | "member";
  last_read_seq: number;
  notify: "all" | "mentions" | "none";
  hidden: number;
  joined_at: string;
  background_json: string | null;
};

export type RoomAccess = {
  see: boolean;
  post: boolean;
  manage: boolean;
  /** Pin, unpin, delete other people's messages. */
  moderate: boolean;
  member: MemberRow | null;
};

export const ROOM_COLUMNS =
  "r.id, r.workspace_id, r.kind, r.name, r.topic, r.icon, r.visibility, r.min_role, r.teamspace_id, r.teamspace_level, r.post_policy, r.dm_key, r.created_by, r.created_at, r.updated_at, r.archived_at, r.last_seq, r.last_message_at, r.category_id, r.background_json";

export async function loadRoom(workspaceId: string, roomId: string): Promise<RoomRow | null> {
  return first<RoomRow>(
    `SELECT ${ROOM_COLUMNS} FROM chat_rooms r WHERE r.id = ? AND r.workspace_id = ?`,
    [roomId, workspaceId],
  );
}

export async function loadMember(roomId: string, userId: string): Promise<MemberRow | null> {
  return first<MemberRow>(
    "SELECT role, last_read_seq, notify, hidden, joined_at, background_json FROM chat_members WHERE room_id = ? AND user_id = ?",
    [roomId, userId],
  );
}

/** Teamspace answers, asked once per request however many channels share a teamspace. */
export type GateCache = Map<string, Promise<string>>;

export async function passesGates(
  ctx: Pick<ChatCtx, "user" | "role">,
  room: Pick<RoomRow, "kind" | "min_role" | "teamspace_id" | "teamspace_level">,
  cache: GateCache = new Map(),
): Promise<boolean> {
  if (room.kind !== "channel") return true;
  if (room.min_role === "admin" && !roleAtLeast(ctx.role, "admin")) return false;
  if (room.teamspace_id) {
    let level = cache.get(room.teamspace_id);
    if (!level) {
      level = resolveTeamspacePermission(ctx.user, room.teamspace_id).catch(() => "none");
      cache.set(room.teamspace_id, level);
    }
    const have = (await level) as Parameters<typeof atLeast>[0];
    if (!atLeast(have, room.teamspace_level ?? "view")) return false;
  }
  return true;
}

export async function roomAccess(
  ctx: ChatCtx,
  room: RoomRow,
  member?: MemberRow | null,
  cache?: GateCache,
): Promise<RoomAccess> {
  const m = member === undefined ? await loadMember(room.id, ctx.user.id) : member;
  const admin = roleAtLeast(ctx.role, "admin");
  const none: RoomAccess = { see: false, post: false, manage: false, moderate: false, member: m };
  if (room.kind !== "channel") {
    if (!m) return none;
    const archived = !!room.archived_at;
    return {
      see: true,
      post: !archived,
      manage: room.kind === "group" && !archived,
      moderate: !archived,
      member: m,
    };
  }
  if (!(await passesGates(ctx, room, cache))) return none;
  if (room.visibility === "private" && !m) return none;
  const owner = m?.role === "owner";
  const archived = !!room.archived_at;
  return {
    see: true,
    post: !archived && (room.post_policy === "everyone" || admin || owner),
    manage: !archived && (admin || owner),
    moderate: admin || owner,
    member: m,
  };
}

/** The room, if this person may see it; otherwise "not found" (rooms never say they exist). */
export async function requireRoom(
  ctx: ChatCtx,
  roomId: string,
): Promise<{ room: RoomRow; access: RoomAccess }> {
  const room = await loadRoom(ctx.workspaceId, roomId);
  if (!room) throw notFound("That conversation isn’t here");
  const access = await roomAccess(ctx, room);
  if (!access.see) throw notFound("That conversation isn’t here");
  return { room, access };
}

/**
 * For sockets and presence, where there is no workspace context: may this person read this
 * room? Null when not (or when there's no such room).
 */
export async function admitChatRoom(
  user: SessionUser | null,
  roomId: string,
): Promise<{ workspaceId: string; room: RoomRow } | null> {
  if (!user || !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(roomId)) return null;
  const row = await first<{ workspace_id: string; chat_off: number }>(
    `SELECT r.workspace_id, COALESCE(json_extract(w.settings_json, '$.chatEnabled'), 1) = 0 AS chat_off
       FROM chat_rooms r JOIN workspace w ON w.id = r.workspace_id WHERE r.id = ?`,
    [roomId],
  );
  // Chat turned off in the workspace closes its rooms too.
  if (!row || row.chat_off) return null;
  const membership = await activeRoleIn(user, row.workspace_id);
  if (!membership || membership.role === "guest") return null;
  const room = await loadRoom(row.workspace_id, roomId);
  if (!room) return null;
  const access = await roomAccess(
    { user, workspaceId: row.workspace_id, role: membership.role },
    room,
  );
  return access.see ? { workspaceId: row.workspace_id, room } : null;
}
