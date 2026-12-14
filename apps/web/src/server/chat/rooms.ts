import {
  type OwnBackground,
  parseBackground,
  parseOwnBackground,
  resolveBackground,
} from "@/lib/chat/background";
import { channelSlug, dmKey } from "@/lib/chat/format";
import {
  CHANNEL_NAME_MAX,
  CHAT_GROUP_MAX,
  CHAT_TOPIC_MAX,
  type ChatCategory,
  type ChatMinRole,
  type ChatNotify,
  type ChatPerson,
  type ChatPostPolicy,
  type ChatRoomSummary,
  type ChatTeamspaceLevel,
  type ChatThinking,
  type ChatVisibility,
} from "@/lib/chat/types";
import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { all, first, raw } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { resolveTeamspacePermission } from "../permissions/targets";
import { releaseMedia } from "../profiles";
import { roleAtLeast } from "../tenancy/membership";
import {
  type ChatCtx,
  type GateCache,
  type MemberRow,
  ROOM_COLUMNS,
  type RoomAccess,
  type RoomRow,
  loadRoom,
  passesGates,
  requireRoom,
  roomAccess,
} from "./access";
import { checkBackground } from "./background";
import { canManageCategories, checkCategory, listCategories } from "./categories";
import { activeWorkspaceMembers, peopleById } from "./directory";
import { fanOut, hydrate, insertMessage, joinRoomRow, roomMemberIds } from "./messages";
import { kickFromRoom, later, publishRoomsChanged, publishToRoom } from "./realtime";

type JoinedRow = RoomRow & {
  m_role: "owner" | "member";
  last_read_seq: number;
  notify: ChatNotify;
  hidden: number;
  joined_at: string;
  m_background_json: string | null;
  member_count: number;
  mention_count: number;
};

const SHOWN_MEMBERS = 8;

async function membersOf(roomIds: string[], except: string): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const part of chunked(roomIds)) {
    const rows = await all<{ room_id: string; user_id: string }>(
      `SELECT room_id, user_id FROM chat_members WHERE room_id IN (${placeholders(part)}) AND user_id <> ? ORDER BY joined_at`,
      [...part, except],
    );
    for (const r of rows) {
      const list = out.get(r.room_id) ?? [];
      list.push(r.user_id);
      out.set(r.room_id, list);
    }
  }
  return out;
}

async function agentsOf(roomIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const part of chunked(roomIds)) {
    const rows = await all<{ room_id: string; agent_id: string }>(
      `SELECT room_id, agent_id FROM chat_room_agents WHERE room_id IN (${placeholders(part)}) ORDER BY added_at`,
      part,
    );
    for (const r of rows) {
      const list = out.get(r.room_id) ?? [];
      list.push(r.agent_id);
      out.set(r.room_id, list);
    }
  }
  return out;
}

/** Whether this person may set a conversation's backdrop for everyone in it. */
export function canShareBackground(ctx: Pick<ChatCtx, "role">, room: RoomRow, access: RoomAccess) {
  if (!access.member || room.archived_at) return false;
  // A channel: whoever manages it. A group: its owner or a workspace admin. A DM: either of the two.
  if (room.kind === "channel") return access.manage;
  if (room.kind === "group")
    return access.member.role === "owner" || roleAtLeast(ctx.role, "admin");
  return true;
}

function backdropOf(room: RoomRow, access: RoomAccess) {
  const shared = parseBackground(room.background_json);
  const { background, source } = resolveBackground(
    shared,
    parseOwnBackground(access.member?.background_json),
  );
  return { background, backgroundSource: source, sharedBackground: shared };
}

function summary(
  room: RoomRow,
  access: RoomAccess,
  extra: {
    role: ChatCtx["role"];
    memberCount: number;
    mentionCount: number;
    members: ChatPerson[];
    agents: string[];
  },
): ChatRoomSummary {
  const m = access.member;
  const lastRead = m ? m.last_read_seq : room.last_seq;
  const unread = m ? Math.max(0, room.last_seq - lastRead) : 0;
  return {
    id: room.id,
    kind: room.kind,
    name: room.name,
    topic: room.topic,
    icon: room.icon,
    visibility: room.visibility,
    minRole: room.min_role,
    teamspaceId: room.teamspace_id,
    teamspaceLevel: room.teamspace_level,
    postPolicy: room.post_policy,
    categoryId: room.kind === "channel" ? room.category_id : null,
    members: extra.members,
    memberCount: extra.memberCount,
    joined: !!m,
    notify: m?.notify ?? "all",
    hidden: !!m?.hidden,
    ...backdropOf(room, access),
    canShareBackground: canShareBackground({ role: extra.role }, room, access),
    lastSeq: room.last_seq,
    lastReadSeq: lastRead,
    lastMessageAt: room.last_message_at,
    unread,
    // In a DM or group everything is for you; in a channel only mentions and replies.
    mentions: room.kind === "channel" ? extra.mentionCount : unread,
    canPost: access.post,
    canManage: access.manage,
    agents: extra.agents,
    createdAt: room.created_at,
  };
}

/** The rooms this person belongs to (and can still see), with unread and mention counts. */
export async function listRooms(ctx: ChatCtx): Promise<{
  rooms: ChatRoomSummary[];
  categories: ChatCategory[];
  /** May this person arrange the workspace's channel categories? */
  canManageCategories: boolean;
}> {
  const rows = await all<JoinedRow>(
    `SELECT ${ROOM_COLUMNS}, m.role AS m_role, m.last_read_seq, m.notify, m.hidden, m.joined_at, m.background_json AS m_background_json,
            (SELECT COUNT(*) FROM chat_members c WHERE c.room_id = r.id) AS member_count,
            (SELECT COUNT(*) FROM chat_mentions x WHERE x.user_id = m.user_id AND x.room_id = r.id AND x.seq > m.last_read_seq) AS mention_count
       FROM chat_members m JOIN chat_rooms r ON r.id = m.room_id
      WHERE m.user_id = ? AND r.workspace_id = ? AND r.archived_at IS NULL`,
    [ctx.user.id, ctx.workspaceId],
  );
  const cache: GateCache = new Map();
  const visible: { row: JoinedRow; access: RoomAccess }[] = [];
  for (const row of rows) {
    const member: MemberRow = {
      role: row.m_role,
      last_read_seq: row.last_read_seq,
      notify: row.notify,
      hidden: row.hidden,
      joined_at: row.joined_at,
      background_json: row.m_background_json,
    };
    const access = await roomAccess(ctx, row, member, cache);
    if (access.see) visible.push({ row, access });
  }
  const conversations = visible.filter((v) => v.row.kind !== "channel").map((v) => v.row.id);
  const [members, agents] = await Promise.all([
    membersOf(conversations, ctx.user.id),
    agentsOf(visible.map((v) => v.row.id)),
  ]);
  const shown = new Set<string>();
  for (const list of members.values()) for (const id of list.slice(0, SHOWN_MEMBERS)) shown.add(id);
  const [people, categories] = await Promise.all([
    peopleById(shown, ctx.workspaceId),
    listCategories(ctx.workspaceId),
  ]);
  return {
    categories,
    canManageCategories: canManageCategories(ctx),
    rooms: visible.map(({ row, access }) =>
      summary(row, access, {
        role: ctx.role,
        memberCount: row.member_count,
        mentionCount: row.mention_count,
        members: (members.get(row.id) ?? [])
          .slice(0, SHOWN_MEMBERS)
          .map((id) => people[id])
          .filter((p): p is ChatPerson => !!p),
        agents: agents.get(row.id) ?? [],
      }),
    ),
  };
}

/** One room as its header sees it (works for a public channel you haven't joined). */
export async function roomSummary(ctx: ChatCtx, roomId: string): Promise<ChatRoomSummary> {
  const { room, access } = await requireRoom(ctx, roomId);
  const [count, mentions, members, agents, thinking] = await Promise.all([
    first<{ n: number }>("SELECT COUNT(*) AS n FROM chat_members WHERE room_id = ?", [room.id]),
    access.member
      ? first<{ n: number }>(
          "SELECT COUNT(*) AS n FROM chat_mentions WHERE user_id = ? AND room_id = ? AND seq > ?",
          [ctx.user.id, room.id, access.member.last_read_seq],
        )
      : null,
    room.kind === "channel" ? null : membersOf([room.id], ctx.user.id),
    agentsOf([room.id]),
    agentRuns(room.id),
  ]);
  const ids = (members?.get(room.id) ?? []).slice(0, SHOWN_MEMBERS);
  const people = await peopleById(ids, ctx.workspaceId);
  return {
    ...summary(room, access, {
      role: ctx.role,
      memberCount: count?.n ?? 0,
      mentionCount: mentions?.n ?? 0,
      members: ids.map((id) => people[id]).filter((p): p is ChatPerson => !!p),
      agents: agents.get(room.id) ?? [],
    }),
    thinking,
  };
}

/** Agents working on a reply in a room. A run that died without cleaning up stops counting after a few minutes. */
export async function agentRuns(roomId: string): Promise<ChatThinking[]> {
  const rows = await all<{ agent_id: string; reply_to: string; activity: string | null }>(
    "SELECT agent_id, reply_to, activity FROM chat_agent_runs WHERE room_id = ? AND started_at > ? LIMIT 10",
    [roomId, new Date(Date.now() - 5 * 60_000).toISOString()],
  );
  return rows.map((t) => ({ agentId: t.agent_id, replyTo: t.reply_to, activity: t.activity }));
}

/** Who is working on a reply in a room the caller can see (for browsers without a socket). */
export async function roomThinking(ctx: ChatCtx, roomId: string): Promise<ChatThinking[]> {
  await requireRoom(ctx, roomId);
  return agentRuns(roomId);
}

/** Public channels this person can find (Browse channels), joined or not. */
export async function browseChannels(ctx: ChatCtx): Promise<{
  channels: (ChatRoomSummary & { preview: string | null })[];
  categories: ChatCategory[];
}> {
  const rows = await all<RoomRow & { member_count: number; joined: number }>(
    `SELECT ${ROOM_COLUMNS},
            (SELECT COUNT(*) FROM chat_members c WHERE c.room_id = r.id) AS member_count,
            (SELECT 1 FROM chat_members c WHERE c.room_id = r.id AND c.user_id = ?) AS joined
       FROM chat_rooms r
      WHERE r.workspace_id = ? AND r.kind = 'channel' AND r.archived_at IS NULL
        AND (r.visibility = 'public' OR EXISTS (SELECT 1 FROM chat_members c WHERE c.room_id = r.id AND c.user_id = ?))
      ORDER BY r.last_message_at DESC NULLS LAST LIMIT 300`,
    [ctx.user.id, ctx.workspaceId, ctx.user.id],
  );
  const cache: GateCache = new Map();
  const out: (ChatRoomSummary & { preview: string | null })[] = [];
  for (const row of rows) {
    const member = row.joined
      ? await first<MemberRow>(
          "SELECT role, last_read_seq, notify, hidden, joined_at FROM chat_members WHERE room_id = ? AND user_id = ?",
          [row.id, ctx.user.id],
        )
      : null;
    const access = await roomAccess(ctx, row, member, cache);
    if (!access.see) continue;
    out.push({
      ...summary(row, access, {
        role: ctx.role,
        memberCount: row.member_count,
        mentionCount: 0,
        members: [],
        agents: [],
      }),
      preview: null,
    });
  }
  return { channels: out, categories: await listCategories(ctx.workspaceId) };
}

// ---------------------------------------------------------------------------------------------
// Creating

export type ChannelInput = {
  name: string;
  topic?: string | null;
  icon?: string | null;
  visibility: ChatVisibility;
  minRole?: ChatMinRole;
  teamspaceId?: string | null;
  teamspaceLevel?: ChatTeamspaceLevel | null;
  postPolicy?: ChatPostPolicy;
  categoryId?: string | null;
  members?: string[];
};

async function checkGates(
  ctx: ChatCtx,
  input: Pick<Partial<ChannelInput>, "minRole" | "teamspaceId">,
): Promise<void> {
  if (input.minRole === "admin" && ctx.role !== "admin" && ctx.role !== "owner")
    throw forbidden("Only admins can make a channel for admins");
  if (input.teamspaceId) {
    const level = await resolveTeamspacePermission(ctx.user, input.teamspaceId);
    if (level === "none") throw notFound("That teamspace isn’t here");
  }
}

function cleanName(name: string): string {
  const slug = channelSlug(name);
  if (!slug) throw badRequest("Give the channel a name");
  if (slug.length > CHANNEL_NAME_MAX) throw badRequest("That name is too long");
  return slug;
}

const cleanTopic = (topic: string | null | undefined) => {
  const value = (topic ?? "").replace(/\s+/g, " ").trim();
  if (value.length > CHAT_TOPIC_MAX) throw badRequest("That topic is too long");
  return value || null;
};

export async function createChannel(ctx: ChatCtx, input: ChannelInput): Promise<ChatRoomSummary> {
  await checkGates(ctx, input);
  const name = cleanName(input.name);
  const categoryId = await checkCategory(ctx, input.categoryId ?? null);
  const id = newId();
  const now = nowIso();
  const db = raw();
  const invited = input.members?.length
    ? [...(await activeWorkspaceMembers(ctx.workspaceId, input.members))].filter(
        (u) => u !== ctx.user.id,
      )
    : [];
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO chat_rooms (id, workspace_id, kind, name, topic, icon, visibility, min_role, teamspace_id, teamspace_level, post_policy, category_id, created_by, created_at, updated_at)
           VALUES (?, ?, 'channel', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          id,
          ctx.workspaceId,
          name,
          cleanTopic(input.topic),
          input.icon ?? null,
          input.visibility,
          input.minRole ?? "member",
          input.teamspaceId ?? null,
          input.teamspaceId ? (input.teamspaceLevel ?? "view") : null,
          input.postPolicy ?? "everyone",
          categoryId,
          ctx.user.id,
          now,
          now,
        ),
      db
        .prepare(
          "INSERT INTO chat_members (room_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)",
        )
        .bind(id, ctx.user.id, now),
      ...invited.map((userId) =>
        db
          .prepare(
            "INSERT OR IGNORE INTO chat_members (room_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)",
          )
          .bind(id, userId, now),
      ),
    ]);
  } catch (e) {
    if (/UNIQUE/i.test((e as Error)?.message ?? "")) throw conflict(`#${name} already exists`);
    throw e;
  }
  if (invited.length) later(publishRoomsChanged(ctx.workspaceId, invited));
  return roomSummary(ctx, id);
}

/** The DM between you and someone (yourself, for notes), made the first time it's opened. */
export async function openDm(ctx: ChatCtx, userId: string): Promise<ChatRoomSummary> {
  if (
    userId !== ctx.user.id &&
    !(await activeWorkspaceMembers(ctx.workspaceId, [userId])).has(userId)
  )
    throw notFound("They aren’t in this workspace");
  const key = dmKey(ctx.user.id, userId);
  const existing = await first<{ id: string }>(
    "SELECT id FROM chat_rooms WHERE workspace_id = ? AND dm_key = ?",
    [ctx.workspaceId, key],
  );
  if (existing) {
    await raw()
      .prepare("UPDATE chat_members SET hidden = 0 WHERE room_id = ? AND user_id = ?")
      .bind(existing.id, ctx.user.id)
      .run();
    return roomSummary(ctx, existing.id);
  }
  const id = newId();
  const now = nowIso();
  const db = raw();
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO chat_rooms (id, workspace_id, kind, visibility, dm_key, created_by, created_at, updated_at)
           VALUES (?, ?, 'dm', 'private', ?, ?, ?, ?)`,
        )
        .bind(id, ctx.workspaceId, key, ctx.user.id, now, now),
      ...[...new Set([ctx.user.id, userId])].map((u) =>
        db
          .prepare(
            "INSERT INTO chat_members (room_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)",
          )
          .bind(id, u, now),
      ),
    ]);
  } catch (e) {
    // Both people opened it at the same moment: the other insert won.
    if (/UNIQUE/i.test((e as Error)?.message ?? "")) {
      const won = await first<{ id: string }>(
        "SELECT id FROM chat_rooms WHERE workspace_id = ? AND dm_key = ?",
        [ctx.workspaceId, key],
      );
      if (won) return roomSummary(ctx, won.id);
    }
    throw e;
  }
  return roomSummary(ctx, id);
}

export async function createGroup(
  ctx: ChatCtx,
  input: { members: string[]; name?: string | null },
): Promise<ChatRoomSummary> {
  const others = [...(await activeWorkspaceMembers(ctx.workspaceId, input.members))].filter(
    (u) => u !== ctx.user.id,
  );
  if (!others.length) throw badRequest("Pick at least one person");
  if (others.length === 1 && !input.name) return openDm(ctx, others[0]!);
  if (others.length + 1 > CHAT_GROUP_MAX)
    throw badRequest(`A group holds ${CHAT_GROUP_MAX} people at most. Make a channel instead.`);
  const id = newId();
  const now = nowIso();
  const db = raw();
  const name = (input.name ?? "").replace(/\s+/g, " ").trim().slice(0, CHANNEL_NAME_MAX) || null;
  await db.batch([
    db
      .prepare(
        `INSERT INTO chat_rooms (id, workspace_id, kind, name, visibility, created_by, created_at, updated_at)
         VALUES (?, ?, 'group', ?, 'private', ?, ?, ?)`,
      )
      .bind(id, ctx.workspaceId, name, ctx.user.id, now, now),
    ...[ctx.user.id, ...others].map((u) =>
      db
        .prepare("INSERT INTO chat_members (room_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)")
        .bind(id, u, u === ctx.user.id ? "owner" : "member", now),
    ),
  ]);
  later(publishRoomsChanged(ctx.workspaceId, others));
  return roomSummary(ctx, id);
}

// ---------------------------------------------------------------------------------------------
// Changing

/** A line in the room ("Ada renamed the channel"), written and sent like any message. */
async function systemLine(ctx: ChatCtx, room: RoomRow, body: string): Promise<void> {
  const fresh = (await loadRoom(ctx.workspaceId, room.id)) ?? room;
  const row = await insertMessage({ room: fresh, authorId: ctx.user.id, kind: "system", body });
  const hydrated = await hydrate(ctx.workspaceId, [row]);
  fanOut({
    room: fresh,
    row,
    message: hydrated.messages[0]!,
    directory: { people: hydrated.people, agents: hydrated.agents },
    pings: [],
    writerId: ctx.user.id,
  });
}

export async function updateRoom(
  ctx: ChatCtx,
  roomId: string,
  patch: Omit<Partial<ChannelInput>, "name"> & { name?: string | null },
): Promise<ChatRoomSummary> {
  const { room, access } = await requireRoom(ctx, roomId);
  if (!access.manage)
    throw forbidden("Only the channel’s owners and workspace admins can change it");
  const sets: string[] = [];
  const params: unknown[] = [];
  const lines: string[] = [];
  if (patch.name !== undefined && room.kind !== "dm") {
    const name =
      room.kind === "channel"
        ? cleanName(patch.name ?? "")
        : (patch.name ?? "").replace(/\s+/g, " ").trim().slice(0, CHANNEL_NAME_MAX) || null;
    if (name !== room.name) {
      sets.push("name = ?");
      params.push(name);
      lines.push(
        name
          ? `renamed the ${room.kind === "channel" ? "channel" : "group"} to **${name}**`
          : "removed the group’s name",
      );
    }
  }
  if (patch.topic !== undefined) {
    const topic = cleanTopic(patch.topic);
    if (topic !== room.topic) {
      sets.push("topic = ?");
      params.push(topic);
      lines.push(topic ? `set the topic: ${topic}` : "cleared the topic");
    }
  }
  if (patch.icon !== undefined) {
    sets.push("icon = ?");
    params.push(patch.icon);
  }
  if (room.kind === "channel") {
    await checkGates(ctx, patch);
    if (patch.visibility) {
      sets.push("visibility = ?");
      params.push(patch.visibility);
      if (patch.visibility !== room.visibility)
        lines.push(
          patch.visibility === "private" ? "made the channel private" : "made the channel public",
        );
    }
    if (patch.minRole) {
      sets.push("min_role = ?");
      params.push(patch.minRole);
    }
    if (patch.teamspaceId !== undefined) {
      sets.push("teamspace_id = ?", "teamspace_level = ?");
      params.push(patch.teamspaceId, patch.teamspaceId ? (patch.teamspaceLevel ?? "view") : null);
    } else if (patch.teamspaceLevel && room.teamspace_id) {
      sets.push("teamspace_level = ?");
      params.push(patch.teamspaceLevel);
    }
    if (patch.postPolicy) {
      sets.push("post_policy = ?");
      params.push(patch.postPolicy);
    }
    // Moving between categories is quiet: no line in the room, it only changes the sidebar.
    if (patch.categoryId !== undefined) {
      sets.push("category_id = ?");
      params.push(await checkCategory(ctx, patch.categoryId));
    }
  }
  if (sets.length) {
    sets.push("updated_at = ?");
    params.push(nowIso(), room.id);
    try {
      await raw()
        .prepare(`UPDATE chat_rooms SET ${sets.join(", ")} WHERE id = ?`)
        .bind(...params)
        .run();
    } catch (e) {
      if (/UNIQUE/i.test((e as Error)?.message ?? ""))
        throw conflict("A channel already has that name");
      throw e;
    }
    for (const line of lines) await systemLine(ctx, room, line);
    // Who may read the room may have changed: everyone connected reconnects through the
    // permission check (src/server/ws.ts), and whoever no longer passes it stays out.
    if (
      patch.visibility ||
      patch.minRole ||
      patch.teamspaceId !== undefined ||
      patch.teamspaceLevel
    )
      later(kickFromRoom(room.id, ["*"]));
    later(publishToRoom(room.id, { t: "room" }));
    later(roomMemberIds(room.id).then((ids) => publishRoomsChanged(ctx.workspaceId, ids)));
  }
  return roomSummary(ctx, room.id);
}

export async function archiveRoom(ctx: ChatCtx, roomId: string, archived: boolean): Promise<void> {
  const room = await loadRoom(ctx.workspaceId, roomId);
  if (!room || room.kind !== "channel") throw notFound("That channel isn’t here");
  const access = await roomAccess(ctx, room);
  if (!access.see || !access.moderate)
    throw forbidden("Only the channel’s owners and admins can archive it");
  try {
    await raw()
      .prepare("UPDATE chat_rooms SET archived_at = ?, updated_at = ? WHERE id = ?")
      .bind(archived ? nowIso() : null, nowIso(), room.id)
      .run();
  } catch (e) {
    if (/UNIQUE/i.test((e as Error)?.message ?? ""))
      throw conflict("A channel with this name exists now. Rename that one first.");
    throw e;
  }
  later(publishToRoom(room.id, { t: "room" }));
  later(roomMemberIds(room.id).then((ids) => publishRoomsChanged(ctx.workspaceId, ids)));
}

export async function joinRoom(ctx: ChatCtx, roomId: string): Promise<ChatRoomSummary> {
  const { room, access } = await requireRoom(ctx, roomId);
  if (room.kind !== "channel") throw forbidden("Ask someone in the conversation to add you");
  if (!access.member) {
    await joinRoomRow(room, ctx.user.id, "member");
    await systemLine(ctx, room, "joined");
  }
  return roomSummary(ctx, room.id);
}

export async function leaveRoom(ctx: ChatCtx, roomId: string): Promise<void> {
  const room = await loadRoom(ctx.workspaceId, roomId);
  if (!room) throw notFound("That conversation isn’t here");
  if (room.kind === "dm") {
    // A DM can't be left, only closed: it comes back with the next message.
    await setMemberPrefs(ctx, roomId, { hidden: true });
    return;
  }
  const member = await first<{ role: string }>(
    "SELECT role FROM chat_members WHERE room_id = ? AND user_id = ?",
    [room.id, ctx.user.id],
  );
  if (!member) return;
  await systemLine(ctx, room, "left");
  await raw()
    .prepare("DELETE FROM chat_members WHERE room_id = ? AND user_id = ?")
    .bind(room.id, ctx.user.id)
    .run();
  // The last owner leaving hands the room to whoever has been there longest.
  if (member.role === "owner")
    await raw()
      .prepare(
        `UPDATE chat_members SET role = 'owner' WHERE room_id = ? AND user_id = (
           SELECT user_id FROM chat_members WHERE room_id = ? ORDER BY joined_at LIMIT 1)
         AND NOT EXISTS (SELECT 1 FROM chat_members WHERE room_id = ? AND role = 'owner')`,
      )
      .bind(room.id, room.id, room.id)
      .run();
  if (room.kind !== "channel" || room.visibility === "private")
    later(kickFromRoom(room.id, [ctx.user.id]));
}

export async function setMemberPrefs(
  ctx: ChatCtx,
  roomId: string,
  prefs: { notify?: ChatNotify; hidden?: boolean; background?: Record<string, unknown> | null },
): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [];
  let swappedOut: string | null = null;
  if (prefs.background !== undefined) {
    const { room } = await requireRoom(ctx, roomId);
    const asked = prefs.background;
    // "No backdrop" only needs remembering when the room has one to be rid of.
    const none = asked?.kind === "none";
    const next = !asked || none ? null : await checkBackground(ctx, roomId, asked);
    const stored: OwnBackground = none && room.background_json ? { kind: "none" } : next;
    const before = await first<{ background_json: string | null }>(
      "SELECT background_json FROM chat_members WHERE room_id = ? AND user_id = ?",
      [roomId, ctx.user.id],
    );
    sets.push("background_json = ?");
    params.push(stored ? JSON.stringify(stored) : null);
    // A picture you swap out is no longer yours to keep paying storage for.
    const old = parseBackground(before?.background_json);
    if (old?.kind === "image" && !(next?.kind === "image" && next.fileId === old.fileId))
      swappedOut = old.fileId;
  }
  if (prefs.notify) {
    sets.push("notify = ?");
    params.push(prefs.notify);
  }
  if (prefs.hidden !== undefined) {
    sets.push("hidden = ?");
    params.push(prefs.hidden ? 1 : 0);
  }
  if (!sets.length) return;
  await raw()
    .prepare(`UPDATE chat_members SET ${sets.join(", ")} WHERE room_id = ? AND user_id = ?`)
    .bind(...params, roomId, ctx.user.id)
    .run();
  // Only once the row no longer names it: the release checks nothing else still does.
  if (swappedOut) later(releaseMedia(ctx.workspaceId, swappedOut));
}

/**
 * Sets (or with null clears) the backdrop everyone in a conversation sees, for whoever may.
 * People who picked their own keep it. The picture, if any, is the setter's upload, counted
 * against the workspace like any other, and let go when it is replaced.
 */
export async function setRoomBackground(
  ctx: ChatCtx,
  roomId: string,
  input: Record<string, unknown> | null,
): Promise<ChatRoomSummary> {
  const { room, access } = await requireRoom(ctx, roomId);
  if (!canShareBackground(ctx, room, access))
    throw forbidden(
      room.kind === "channel"
        ? "Only the channel’s owners and workspace admins can set its background"
        : "Only the group’s owner and workspace admins can set its background",
    );
  const next = input ? await checkBackground(ctx, roomId, input) : null;
  const old = parseBackground(room.background_json);
  const changed = JSON.stringify(old) !== JSON.stringify(next);
  if (changed) {
    await raw()
      .prepare("UPDATE chat_rooms SET background_json = ?, updated_at = ? WHERE id = ?")
      .bind(next ? JSON.stringify(next) : null, nowIso(), room.id)
      .run();
    if (old?.kind === "image" && !(next?.kind === "image" && next.fileId === old.fileId))
      later(releaseMedia(ctx.workspaceId, old.fileId));
    await systemLine(
      ctx,
      room,
      next ? "changed the chat background" : "removed the chat background",
    );
    later(publishToRoom(room.id, { t: "room" }));
  }
  return roomSummary(ctx, room.id);
}

export type RoomMember = ChatPerson & { role: "owner" | "member"; joinedAt: string };

export async function listMembers(ctx: ChatCtx, roomId: string): Promise<RoomMember[]> {
  const { room } = await requireRoom(ctx, roomId);
  const rows = await all<{ user_id: string; role: "owner" | "member"; joined_at: string }>(
    "SELECT user_id, role, joined_at FROM chat_members WHERE room_id = ? ORDER BY role = 'owner' DESC, joined_at LIMIT 500",
    [room.id],
  );
  const people = await peopleById(
    rows.map((r) => r.user_id),
    ctx.workspaceId,
  );
  return rows
    .map((r) =>
      people[r.user_id] ? { ...people[r.user_id]!, role: r.role, joinedAt: r.joined_at } : null,
    )
    .filter((m): m is RoomMember => !!m);
}

export async function addMembers(ctx: ChatCtx, roomId: string, userIds: string[]): Promise<void> {
  const { room, access } = await requireRoom(ctx, roomId);
  if (room.kind === "dm") throw badRequest("Start a group to bring more people in");
  if (!access.member || room.archived_at) throw forbidden("Join first to add people");
  // Anyone in a channel may bring people in (as on Slack); they must pass its gates.
  const found = [...(await activeWorkspaceMembers(ctx.workspaceId, userIds))];
  const existing = new Set(await roomMemberIds(room.id));
  const adding: string[] = [];
  for (const userId of found) {
    if (existing.has(userId)) continue;
    if (room.kind === "channel") {
      const role = await first<{ role: ChatCtx["role"] }>(
        "SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
        [ctx.workspaceId, userId],
      );
      const user = await first<{ id: string }>("SELECT id FROM users WHERE id = ?", [userId]);
      if (!role || !user) continue;
      const fakeCtx = { user: { id: userId } as ChatCtx["user"], role: role.role };
      if (!(await passesGates(fakeCtx, room, new Map()))) continue;
    }
    adding.push(userId);
  }
  if (!adding.length)
    throw badRequest("Nobody to add: they’re here already or can’t see this channel");
  if (room.kind === "group" && existing.size + adding.length > CHAT_GROUP_MAX)
    throw badRequest(`A group holds ${CHAT_GROUP_MAX} people at most. Make a channel instead.`);
  for (const userId of adding) await joinRoomRow(room, userId, "member");
  await systemLine(ctx, room, `added ${adding.map((id) => `<@${id}>`).join(" ")}`);
  later(publishRoomsChanged(ctx.workspaceId, adding));
}

export async function removeMember(ctx: ChatCtx, roomId: string, userId: string): Promise<void> {
  if (userId === ctx.user.id) return leaveRoom(ctx, roomId);
  const { room, access } = await requireRoom(ctx, roomId);
  if (room.kind === "dm" || !access.manage) throw forbidden("You can’t remove people here");
  await raw()
    .prepare("DELETE FROM chat_members WHERE room_id = ? AND user_id = ?")
    .bind(room.id, userId)
    .run();
  await systemLine(ctx, room, `removed <@${userId}>`);
  later(publishRoomsChanged(ctx.workspaceId, [userId]));
  if (room.kind !== "channel" || room.visibility === "private")
    later(kickFromRoom(room.id, [userId]));
}
