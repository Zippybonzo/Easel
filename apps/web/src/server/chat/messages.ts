import { parseActivityBody } from "@/lib/activities/registry";
import type { ChatWhisper } from "@/lib/chat/automations";
import {
  type BodyMentions,
  CUSTOM_EMOJI_TOKEN,
  MENTION_TOKEN,
  broadcastOf,
  excerpt,
  ftsQuery,
  imageFileIds,
  neutraliseActivityTokens,
  parseMentions,
  plainBody,
  settleGifs,
  settleImages,
  settleStickers,
  stickerFileIds,
} from "@/lib/chat/format";
import {
  CHAT_SEARCH_MAX_OFFSET,
  CHAT_SEARCH_ROOMS_PER_QUERY,
  type ChatSearchOptions,
  dayBound,
  ftsMatch,
} from "@/lib/chat/search";
import {
  CHAT_BODY_MAX,
  CHAT_PAGE_SIZE,
  type ChatAgent,
  type ChatDirectory,
  type ChatMessage,
  type ChatMessagesPage,
  type ChatPerson,
  type ChatReaction,
  type ChatSearchHit,
} from "@/lib/chat/types";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import { isId, newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { all, first, raw } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { isImage } from "../files";
import {
  type ChatCtx,
  type GateCache,
  ROOM_COLUMNS,
  type RoomRow,
  requireRoom,
  roomAccess,
} from "./access";
import { activeWorkspaceMembers, agentsById, peopleById } from "./directory";
import { later, liveMembers, publishToRoom, publishUnread } from "./realtime";

type MessageRow = {
  id: string;
  room_id: string;
  seq: number;
  author_id: string;
  agent_id: string | null;
  kind: "text" | "system";
  body: string;
  reply_to_id: string | null;
  reply_ping: number;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
  pinned_at: string | null;
};

const MESSAGE_COLUMNS =
  "m.id, m.room_id, m.seq, m.author_id, m.agent_id, m.kind, m.body, m.reply_to_id, m.reply_ping, m.created_at, m.edited_at, m.deleted_at, m.pinned_at";

const MAX_REACTION_KINDS = 20;
/** A Unicode emoji, or one of the workspace's own (`<:name:fileId>`). */
const EMOJI = /^(?:[^\s<>"'`]{1,32}|<:[A-Za-z0-9_+-]{1,32}:[A-Za-z0-9_-]{8,40}>)$/u;

/** The workspace's own emoji by file id, for checking `<:name:fileId>` tokens. */
async function workspaceEmojiFiles(workspaceId: string, fileIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const part of chunked([...new Set(fileIds)])) {
    const rows = await all<{ file_id: string }>(
      `SELECT file_id FROM workspace_emoji WHERE workspace_id = ? AND file_id IN (${placeholders(part)})`,
      [workspaceId, ...part],
    );
    for (const r of rows) out.add(r.file_id);
  }
  return out;
}

/**
 * The images a person may put in a message: their own finished uploads in this workspace, and
 * only pictures. Anyone else's file stays out, so a message can't hand a room a file from a page
 * its readers can't open.
 */
async function ownImages(
  workspaceId: string,
  authorId: string,
  fileIds: string[],
): Promise<Set<string>> {
  const out = new Set<string>();
  for (const part of chunked(fileIds.filter(isId))) {
    const rows = await all<{ id: string; mime: string }>(
      `SELECT id, mime FROM files WHERE workspace_id = ? AND uploaded_by = ? AND status = 'ready' AND kind = 'upload' AND id IN (${placeholders(part)})`,
      [workspaceId, authorId, ...part],
    );
    for (const r of rows) if (isImage(r.mime)) out.add(r.id);
  }
  return out;
}

async function workspaceStickerFiles(workspaceId: string, fileIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const part of chunked([...new Set(fileIds)])) {
    const rows = await all<{ file_id: string }>(
      `SELECT file_id FROM workspace_stickers WHERE workspace_id = ? AND file_id IN (${placeholders(part)})`,
      [workspaceId, ...part],
    );
    for (const r of rows) out.add(r.file_id);
  }
  return out;
}

/**
 * What the server keeps of a body: custom emoji that aren't this workspace's become plain
 * `:name:`, a room-wide ping this person may not send becomes plain words, a GIF from a host
 * we don't proxy becomes the word "GIF" (`settleGifs`), and an image that isn't the author's
 * own upload becomes the word "Image" (`settleImages`).
 */
async function settleBody(
  workspaceId: string,
  authorId: string,
  body: string,
  mayBroadcast: (wide: "here" | "channel") => boolean,
): Promise<string> {
  const emojiIds = [...body.matchAll(CUSTOM_EMOJI_TOKEN)].map((m) => m[2]!);
  const known = emojiIds.length ? await workspaceEmojiFiles(workspaceId, emojiIds) : new Set();
  const imageIds = imageFileIds(body);
  const images = imageIds.length
    ? await ownImages(workspaceId, authorId, imageIds)
    : new Set<string>();
  const stickerIds = stickerFileIds(body);
  const stickers = stickerIds.length
    ? await workspaceStickerFiles(workspaceId, stickerIds)
    : new Set<string>();
  return settleStickers(settleImages(settleGifs(body), images), stickers)
    .replace(CUSTOM_EMOJI_TOKEN, (token, name: string, fileId: string) =>
      known.has(fileId) ? token : `:${name}:`,
    )
    .replace(MENTION_TOKEN, (token, kind: string, id: string) => {
      if (kind !== "!") return token;
      const wide = broadcastOf(id);
      return wide && mayBroadcast(wide) ? `<!${wide}>` : `@${id}`;
    });
}

/**
 * Who may ping a whole room. In a DM or group every message already reaches everyone. In a
 * channel anyone who can post may use @here (only the people around right now); @channel, which
 * reaches everyone in it, is for its managers, or anyone while the channel is small.
 */
export const BROADCAST_OPEN_UP_TO = 20;
function broadcastRule(room: RoomRow, manage: boolean, memberCount: number) {
  return (wide: "here" | "channel") =>
    room.kind !== "channel" || wide === "here" || manage || memberCount <= BROADCAST_OPEN_UP_TO;
}

// ---------------------------------------------------------------------------------------------
// Reading

async function reactionsFor(ids: string[]): Promise<Map<string, ChatReaction[]>> {
  const out = new Map<string, ChatReaction[]>();
  for (const part of chunked(ids)) {
    const rows = await all<{ message_id: string; user_id: string; emoji: string }>(
      `SELECT message_id, user_id, emoji FROM chat_reactions WHERE message_id IN (${placeholders(part)}) ORDER BY created_at`,
      part,
    );
    for (const r of rows) {
      const list = out.get(r.message_id) ?? [];
      let entry = list.find((x) => x.emoji === r.emoji);
      if (!entry) {
        entry = { emoji: r.emoji, count: 0, users: [] };
        list.push(entry);
      }
      entry.count++;
      entry.users.push(r.user_id);
      out.set(r.message_id, list);
    }
  }
  return out;
}

/** Turns rows into messages with their reply excerpts and reactions, plus who they name. */
export async function hydrate(
  workspaceId: string,
  rows: MessageRow[],
): Promise<{ messages: ChatMessage[] } & ChatDirectory> {
  if (!rows.length) return { messages: [], people: {}, agents: {} };
  const replyIds = [...new Set(rows.map((r) => r.reply_to_id).filter((v): v is string => !!v))];
  const replies = new Map<string, MessageRow>();
  for (const part of chunked(replyIds)) {
    const found = await all<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM chat_messages m WHERE m.id IN (${placeholders(part)})`,
      part,
    );
    for (const r of found) replies.set(r.id, r);
  }
  const reactions = await reactionsFor(rows.map((r) => r.id));

  const peopleIds = new Set<string>();
  const agentIds = new Set<string>();
  const roomIds = new Set<string>();
  const note = (row: MessageRow) => {
    peopleIds.add(row.author_id);
    if (row.agent_id) agentIds.add(row.agent_id);
    if (row.deleted_at) return;
    const m = parseMentions(row.body);
    for (const id of m.users) peopleIds.add(id);
    for (const id of m.agents) agentIds.add(id);
    for (const id of m.rooms) roomIds.add(id);
  };
  for (const r of rows) note(r);
  for (const r of replies.values()) note(r);
  for (const list of reactions.values())
    for (const x of list) for (const u of x.users) peopleIds.add(u);

  const [people, agents] = await Promise.all([
    peopleById(peopleIds, workspaceId),
    agentsById(workspaceId, agentIds),
  ]);
  const roomNames = await roomNamesById(workspaceId, roomIds);
  const names = {
    person: (id: string) => people[id]?.name,
    agent: (id: string) => agents[id]?.name,
    room: (id: string) => roomNames.get(id),
  };

  const messages = rows.map((r): ChatMessage => {
    const reply = r.reply_to_id ? replies.get(r.reply_to_id) : undefined;
    return {
      id: r.id,
      roomId: r.room_id,
      seq: r.seq,
      authorId: r.author_id,
      agentId: r.agent_id,
      kind: r.kind,
      body: r.deleted_at ? "" : r.body,
      replyTo: reply
        ? {
            id: reply.id,
            seq: reply.seq,
            authorId: reply.author_id,
            agentId: reply.agent_id,
            excerpt: reply.deleted_at ? "" : excerpt(reply.body, 120, names),
            deleted: !!reply.deleted_at,
            ping: r.reply_ping !== 0,
          }
        : r.reply_to_id
          ? {
              id: r.reply_to_id,
              seq: 0,
              authorId: "",
              agentId: null,
              excerpt: "",
              deleted: true,
              ping: r.reply_ping !== 0,
            }
          : null,
      createdAt: r.created_at,
      editedAt: r.edited_at,
      deleted: !!r.deleted_at,
      pinnedAt: r.pinned_at,
      reactions: r.deleted_at ? [] : (reactions.get(r.id) ?? []),
    };
  });
  return { messages, people, agents };
}

/** Channel names for `<#id>` chips; the client re-checks access before linking. */
async function roomNamesById(workspaceId: string, ids: Set<string>): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const list = [...ids].filter(isId);
  for (const part of chunked(list)) {
    const rows = await all<{ id: string; name: string | null; visibility: string }>(
      `SELECT id, name, visibility FROM chat_rooms WHERE workspace_id = ? AND kind = 'channel' AND id IN (${placeholders(part)})`,
      [workspaceId, ...part],
    );
    for (const r of rows) if (r.name && r.visibility === "public") out.set(r.id, r.name);
  }
  return out;
}

export async function listMessages(
  ctx: ChatCtx,
  roomId: string,
  opts: { before?: number; after?: number; around?: string; limit?: number },
): Promise<ChatMessagesPage> {
  await requireRoom(ctx, roomId);
  const limit = Math.min(100, Math.max(1, opts.limit ?? CHAT_PAGE_SIZE));
  let rows: MessageRow[];
  let hasOlder = false;
  let hasNewer = false;
  if (opts.around) {
    const target = await first<{ seq: number }>(
      "SELECT seq FROM chat_messages WHERE id = ? AND room_id = ?",
      [opts.around, roomId],
    );
    if (!target) throw notFound("That message isn’t here any more");
    const half = Math.floor(limit / 2);
    const older = await all<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM chat_messages m WHERE m.room_id = ? AND m.seq <= ? ORDER BY m.seq DESC LIMIT ?`,
      [roomId, target.seq, half + 1],
    );
    const newer = await all<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM chat_messages m WHERE m.room_id = ? AND m.seq > ? ORDER BY m.seq ASC LIMIT ?`,
      [roomId, target.seq, half + 1],
    );
    hasOlder = older.length > half;
    hasNewer = newer.length > half;
    rows = [...older.slice(0, half).reverse(), ...newer.slice(0, half)];
  } else if (opts.after !== undefined) {
    const found = await all<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM chat_messages m WHERE m.room_id = ? AND m.seq > ? ORDER BY m.seq ASC LIMIT ?`,
      [roomId, opts.after, limit + 1],
    );
    hasNewer = found.length > limit;
    rows = found.slice(0, limit);
  } else {
    const found = await all<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM chat_messages m WHERE m.room_id = ?${opts.before !== undefined ? " AND m.seq < ?" : ""} ORDER BY m.seq DESC LIMIT ?`,
      opts.before !== undefined ? [roomId, opts.before, limit + 1] : [roomId, limit + 1],
    );
    hasOlder = found.length > limit;
    rows = found.slice(0, limit).reverse();
  }
  const hydrated = await hydrate(ctx.workspaceId, rows);
  return { ...hydrated, hasOlder, hasNewer };
}

export async function listPinned(ctx: ChatCtx, roomId: string): Promise<ChatMessagesPage> {
  await requireRoom(ctx, roomId);
  const rows = await all<MessageRow>(
    `SELECT ${MESSAGE_COLUMNS} FROM chat_messages m WHERE m.room_id = ? AND m.pinned_at IS NOT NULL AND m.deleted_at IS NULL ORDER BY m.pinned_at DESC LIMIT 50`,
    [roomId],
  );
  return { ...(await hydrate(ctx.workspaceId, rows)), hasOlder: false, hasNewer: false };
}

async function loadMessage(roomId: string | null, id: string): Promise<MessageRow | null> {
  return first<MessageRow>(
    `SELECT ${MESSAGE_COLUMNS} FROM chat_messages m WHERE m.id = ?${roomId ? " AND m.room_id = ?" : ""}`,
    roomId ? [id, roomId] : [id],
  );
}

// ---------------------------------------------------------------------------------------------
// Writing

/** Who a message pings: people it mentions who belong here, and the author of what it answers. */
async function pingsFor(
  room: RoomRow,
  mentions: BodyMentions,
  replyTo: MessageRow | null,
  authorId: string,
  members?: string[],
  /** The replier left "ping" on (the default): the person answered is told. */
  replyPing = true,
): Promise<string[]> {
  const ids = new Set(mentions.users);
  if (replyPing && replyTo && !replyTo.agent_id && replyTo.kind === "text")
    ids.add(replyTo.author_id);
  if (mentions.broadcast && members) {
    // @here reaches the members who are around (have Easel open); @channel all of them.
    const around = mentions.broadcast === "here" ? await liveMembers(room.workspace_id) : null;
    for (const id of members) if (!around || around.has(id)) ids.add(id);
  }
  ids.delete(authorId);
  if (!ids.size) return [];
  return [...(await activeWorkspaceMembers(room.workspace_id, [...ids]))];
}

export type InsertInput = {
  room: RoomRow;
  id?: string;
  authorId: string;
  agentId?: string | null;
  kind?: "text" | "system";
  body: string;
  replyToId?: string | null;
  /** Whether the reply pings whoever it answers (default on). */
  replyPing?: boolean;
  pings?: string[];
  /** Words for search: the body with names spelled out. */
  searchText?: string;
  /** The author has now read everything up to this message. */
  markRead?: boolean;
  /** The body carries an activity card (`<activity:…>`); only the server's own code sets this. */
  activity?: boolean;
};

/**
 * Writes one message in one atomic batch: the room's sequence moves on, the message takes the
 * new number, it is indexed for search, the people it pings are noted, and closed DMs reopen.
 */
export async function insertMessage(input: InsertInput): Promise<MessageRow> {
  const db = raw();
  const id = input.id ?? newId();
  const now = nowIso();
  const room = input.room;
  const body = input.activity ? input.body : neutraliseActivityTokens(input.body);
  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        "UPDATE chat_rooms SET last_seq = last_seq + 1, last_message_at = ?, updated_at = ? WHERE id = ?",
      )
      .bind(now, now, room.id),
    db
      .prepare(
        `INSERT INTO chat_messages (id, room_id, seq, author_id, agent_id, kind, body, reply_to_id, reply_ping, created_at)
         VALUES (?, ?, (SELECT last_seq FROM chat_rooms WHERE id = ?), ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        room.id,
        room.id,
        input.authorId,
        input.agentId ?? null,
        input.kind ?? "text",
        body,
        input.replyToId ?? null,
        input.replyPing === false ? 0 : 1,
        now,
      ),
  ];
  if ((input.kind ?? "text") === "text") {
    stmts.push(
      db
        .prepare("INSERT INTO chat_fts (ws, room, body) VALUES (?, ?, ?)")
        .bind(room.workspace_id, room.id, input.searchText ?? plainBody(input.body)),
      db
        .prepare("UPDATE chat_messages SET search_rowid = last_insert_rowid() WHERE id = ?")
        .bind(id),
    );
  }
  if ((input.kind ?? "text") === "text")
    for (const fileId of imageFileIds(input.body))
      stmts.push(
        db
          .prepare(
            "INSERT OR IGNORE INTO chat_files (message_id, file_id, room_id) VALUES (?, ?, ?)",
          )
          .bind(id, fileId, room.id),
      );
  for (const userId of input.pings ?? [])
    stmts.push(
      db
        .prepare(
          "INSERT OR IGNORE INTO chat_mentions (user_id, message_id, room_id, seq) SELECT ?, id, room_id, seq FROM chat_messages WHERE id = ?",
        )
        .bind(userId, id),
    );
  if (input.markRead)
    stmts.push(
      db
        .prepare(
          "UPDATE chat_members SET last_read_seq = (SELECT seq FROM chat_messages WHERE id = ?), hidden = 0 WHERE room_id = ? AND user_id = ?",
        )
        .bind(id, room.id, input.authorId),
    );
  if (room.kind !== "channel")
    stmts.push(
      db
        .prepare("UPDATE chat_members SET hidden = 0 WHERE room_id = ? AND hidden = 1")
        .bind(room.id),
    );
  await db.batch(stmts);
  const row = await loadMessage(room.id, id);
  if (!row) throw new Error("message vanished after insert");
  return row;
}

export async function roomMemberIds(roomId: string): Promise<string[]> {
  const rows = await all<{ user_id: string }>(
    "SELECT user_id FROM chat_members WHERE room_id = ?",
    [roomId],
  );
  return rows.map((r) => r.user_id);
}

/**
 * After a message is written: the people in the room see it at once (if anyone else is there),
 * live members get an unread nudge, and agents it asks for are woken. All in the background.
 */
export function fanOut(input: {
  room: RoomRow;
  row: MessageRow;
  message: ChatMessage;
  directory: ChatDirectory;
  pings: string[];
  writerId: string | null;
}): void {
  const { room, message, directory } = input;
  later(
    (async () => {
      await publishToRoom(room.id, {
        t: "message",
        message,
        people: directory.people,
        agents: directory.agents,
      });
      const members = await roomMemberIds(room.id);
      // Every message in a DM or group pings its members; in a channel only mentions and replies.
      const pings = new Set(room.kind === "channel" ? input.pings : members);
      const author = message.agentId
        ? directory.agents[message.agentId]?.name
        : directory.people[message.authorId]?.name;
      const preview =
        message.kind === "text"
          ? excerpt(message.body, 90, {
              person: (id) => directory.people[id]?.name,
              agent: (id) => directory.agents[id]?.name,
            })
          : undefined;
      await publishUnread({
        workspaceId: room.workspace_id,
        writerId: input.writerId,
        members,
        pings,
        event: {
          t: "unread",
          roomId: room.id,
          seq: message.seq,
          from: author ?? undefined,
          preview,
        },
      });
      // People it pings who don't have Easel open hear about it on their devices.
      const away = [...pings].filter((id) => id !== input.writerId && members.includes(id));
      if (away.length && author && message.kind === "text") {
        const { pushChatMessage } = await import("../push");
        await pushChatMessage({
          workspaceId: room.workspace_id,
          roomId: room.id,
          messageId: message.id,
          users: away,
          live: await liveMembers(room.workspace_id),
          title:
            room.kind === "dm"
              ? author
              : `${author} in ${room.kind === "channel" ? `#${room.name}` : (room.name ?? "a group")}`,
          body: preview || "Sent a message",
        });
      }
    })(),
  );
}

export const postSchemaLimits = { body: CHAT_BODY_MAX };

export async function postMessage(
  ctx: ChatCtx,
  roomId: string,
  input: {
    body: string;
    replyTo?: string | null;
    id?: string | null;
    /** Ping (and wake, if it's an agent) whoever this replies to. On unless turned off. */
    ping?: boolean;
  },
): Promise<
  {
    message: ChatMessage;
    woken: string[];
    /** People it mentions who aren't in the room, so weren't told (the sender may add them). */
    notInRoom: string[];
    /** Private answers from automations, already written (for the sender's screen only). */
    whispers: ChatWhisper[];
    /** An automation is writing an answer only the sender will see. */
    privateWait: boolean;
  } & ChatDirectory
> {
  const typed = input.body.replace(/\r\n?/g, "\n").replace(/\s+$/, "").replace(/^\n+/, "");
  if (!typed.trim()) throw badRequest("Write something first");
  if (typed.length > CHAT_BODY_MAX)
    throw badRequest(`Messages can be ${CHAT_BODY_MAX} characters at most`);
  const { room, access } = await requireRoom(ctx, roomId);
  if (!access.post)
    throw forbidden(
      room.archived_at ? "This conversation is archived" : "Only admins can post in this channel",
    );

  // A client-made id keeps retries from posting twice, and lets the sender match the echo.
  const clientId = input.id && isId(input.id) ? input.id : null;
  if (clientId) {
    const existing = await loadMessage(room.id, clientId);
    if (existing) {
      if (existing.author_id !== ctx.user.id) throw badRequest("That message id is taken");
      const hydrated = await hydrate(ctx.workspaceId, [existing]);
      return {
        message: hydrated.messages[0]!,
        people: hydrated.people,
        agents: hydrated.agents,
        woken: [],
        notInRoom: [],
        whispers: [],
        privateWait: false,
      };
    }
  }

  // Posting in a public channel you can see joins it, as on Discord.
  if (!access.member) await joinRoomRow(room, ctx.user.id, "member");

  const replyTo = input.replyTo ? await loadMessage(room.id, input.replyTo) : null;
  if (input.replyTo && (!replyTo || replyTo.deleted_at)) throw badRequest("That message is gone");
  const members = await roomMemberIds(room.id);
  const body = await settleBody(
    ctx.workspaceId,
    ctx.user.id,
    typed,
    broadcastRule(room, access.manage, members.length),
  );
  const mentions = parseMentions(body);
  const replyPing = input.ping !== false;
  const pings = await pingsFor(room, mentions, replyTo, ctx.user.id, members, replyPing);
  const named = await peopleById(mentions.users);
  const agentNames = await agentsById(ctx.workspaceId, mentions.agents);
  const searchText = plainBody(
    body,
    { person: (id) => named[id]?.name, agent: (id) => agentNames[id]?.name },
    { spoilers: true },
  );
  const inRoom = new Set(members);
  inRoom.add(ctx.user.id);
  const notInRoom = mentions.users.filter((id) => !inRoom.has(id) && named[id]);

  const row = await insertMessage({
    room,
    id: clientId ?? undefined,
    authorId: ctx.user.id,
    body,
    replyToId: replyTo?.id ?? null,
    replyPing: !replyTo || replyPing,
    pings,
    searchText,
    markRead: true,
  });
  const hydrated = await hydrate(ctx.workspaceId, [row]);
  const message = hydrated.messages[0]!;
  const directory = { people: hydrated.people, agents: hydrated.agents };
  fanOut({ room, row, message, directory, pings, writerId: ctx.user.id });

  const { wakeAgents } = await import("./agents");
  // A reply to an agent asks it again, unless the replier turned the ping off.
  const woken = await wakeAgents({
    ctx,
    room,
    message: row,
    mentions,
    replyTo: replyPing ? replyTo : null,
  });
  // Automations answer too (keyword rules; an AI rule's answer comes later, like an agent's).
  const { respondToMessage } = await import("./automations");
  const bot = await respondToMessage({ ctx, room, message: row });
  return {
    message,
    ...directory,
    woken: [...woken, ...bot.woken],
    notInRoom,
    whispers: bot.whispers,
    privateWait: bot.privateWoken,
  };
}

export async function editMessage(
  ctx: ChatCtx,
  roomId: string,
  messageId: string,
  body: string,
): Promise<ChatMessage> {
  const typed = neutraliseActivityTokens(body.replace(/\r\n?/g, "\n").replace(/\s+$/, ""));
  if (!typed.trim()) throw badRequest("A message can’t be empty. Delete it instead.");
  if (typed.length > CHAT_BODY_MAX)
    throw badRequest(`Messages can be ${CHAT_BODY_MAX} characters at most`);
  const { room, access } = await requireRoom(ctx, roomId);
  // An edit never pings a whole room: a room-wide ping only stays if the message had it.
  const had = parseMentions((await loadMessage(room.id, messageId))?.body ?? "").broadcast;
  const text = await settleBody(
    ctx.workspaceId,
    ctx.user.id,
    typed,
    (wide) => had === wide || (had === "channel" && wide === "here"),
  );
  const row = await loadMessage(room.id, messageId);
  if (!row || row.deleted_at) throw notFound("That message isn’t here any more");
  if (row.author_id !== ctx.user.id || row.agent_id || row.kind !== "text")
    throw forbidden("You can only edit your own messages");
  if (parseActivityBody(row.body)) throw forbidden("Activities can’t be edited");
  if (!access.see || room.archived_at) throw forbidden("This conversation is archived");
  const mentions = { ...parseMentions(text), broadcast: null };
  const replyTo = row.reply_to_id ? await loadMessage(room.id, row.reply_to_id) : null;
  const pings = await pingsFor(
    room,
    mentions,
    replyTo,
    ctx.user.id,
    undefined,
    row.reply_ping !== 0,
  );
  const named = await peopleById(mentions.users);
  const db = raw();
  const now = nowIso();
  await db.batch([
    db
      .prepare("UPDATE chat_messages SET body = ?, edited_at = ? WHERE id = ?")
      .bind(text, now, row.id),
    db
      .prepare(
        "UPDATE chat_fts SET body = ? WHERE rowid = (SELECT search_rowid FROM chat_messages WHERE id = ?)",
      )
      .bind(plainBody(text, { person: (id) => named[id]?.name }, { spoilers: true }), row.id),
    // The room may read the images the message shows now, and no longer the ones it dropped.
    db
      .prepare("DELETE FROM chat_files WHERE message_id = ?")
      .bind(row.id),
    ...imageFileIds(text).map((fileId) =>
      db
        .prepare("INSERT OR IGNORE INTO chat_files (message_id, file_id, room_id) VALUES (?, ?, ?)")
        .bind(row.id, fileId, room.id),
    ),
    ...pings.map((userId) =>
      db
        .prepare(
          "INSERT OR IGNORE INTO chat_mentions (user_id, message_id, room_id, seq) VALUES (?, ?, ?, ?)",
        )
        .bind(userId, row.id, room.id, row.seq),
    ),
  ]);
  const fresh = await loadMessage(room.id, row.id);
  const hydrated = await hydrate(ctx.workspaceId, [fresh!]);
  const message = hydrated.messages[0]!;
  later(publishToRoom(room.id, { t: "edit", message }));
  return message;
}

export async function deleteMessage(
  ctx: ChatCtx,
  roomId: string,
  messageId: string,
): Promise<void> {
  const { room, access } = await requireRoom(ctx, roomId);
  const row = await loadMessage(room.id, messageId);
  if (!row || row.deleted_at) return;
  // Your own messages, an agent's answer to you, or anything if you moderate the room.
  if (row.author_id !== ctx.user.id && !access.moderate)
    throw forbidden("You can only delete your own messages");
  const db = raw();
  const now = nowIso();
  await db.batch([
    db
      .prepare(
        "DELETE FROM chat_fts WHERE rowid = (SELECT search_rowid FROM chat_messages WHERE id = ?)",
      )
      .bind(row.id),
    db
      .prepare(
        "UPDATE chat_messages SET deleted_at = ?, body = '', pinned_at = NULL, pinned_by = NULL, search_rowid = NULL WHERE id = ?",
      )
      .bind(now, row.id),
    db.prepare("DELETE FROM chat_mentions WHERE message_id = ?").bind(row.id),
    db.prepare("DELETE FROM chat_reactions WHERE message_id = ?").bind(row.id),
    db.prepare("DELETE FROM chat_files WHERE message_id = ?").bind(row.id),
  ]);
  later(publishToRoom(room.id, { t: "delete", id: row.id, seq: row.seq }));
}

export async function toggleReaction(
  ctx: ChatCtx,
  roomId: string,
  messageId: string,
  emoji: string,
  on: boolean,
): Promise<ChatReaction[]> {
  if (!EMOJI.test(emoji)) throw badRequest("That isn’t an emoji");
  const custom = /^<:[^:]+:([^>]+)>$/.exec(emoji)?.[1];
  if (on && custom && !(await workspaceEmojiFiles(ctx.workspaceId, [custom])).has(custom))
    throw badRequest("That emoji isn’t in this workspace any more");
  const { room, access } = await requireRoom(ctx, roomId);
  if (room.archived_at) throw forbidden("This conversation is archived");
  // Reacting is lighter than writing: anyone who can read a public channel may, as on Discord,
  // but not in an announcements channel you can't post in unless you're a member.
  if (!access.post && !access.member) throw forbidden("You can’t react here");
  const row = await loadMessage(room.id, messageId);
  if (!row || row.deleted_at) throw notFound("That message isn’t here any more");
  if (on) {
    const kinds = await first<{ n: number; mine: number }>(
      "SELECT COUNT(DISTINCT emoji) AS n, SUM(CASE WHEN emoji = ? THEN 1 ELSE 0 END) AS mine FROM chat_reactions WHERE message_id = ?",
      [emoji, row.id],
    );
    if ((kinds?.n ?? 0) >= MAX_REACTION_KINDS && !kinds?.mine)
      throw badRequest("That message has as many different reactions as it can hold");
    await raw()
      .prepare(
        "INSERT OR IGNORE INTO chat_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)",
      )
      .bind(row.id, ctx.user.id, emoji, nowIso())
      .run();
  } else
    await raw()
      .prepare("DELETE FROM chat_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?")
      .bind(row.id, ctx.user.id, emoji)
      .run();
  const reactions = (await reactionsFor([row.id])).get(row.id) ?? [];
  later(publishToRoom(room.id, { t: "reactions", id: row.id, reactions }));
  return reactions;
}

export async function setPinned(
  ctx: ChatCtx,
  roomId: string,
  messageId: string,
  pinned: boolean,
): Promise<string | null> {
  const { room, access } = await requireRoom(ctx, roomId);
  if (!access.moderate) throw forbidden("Only the channel’s owners and workspace admins can pin");
  const row = await loadMessage(room.id, messageId);
  if (!row || row.deleted_at) throw notFound("That message isn’t here any more");
  const at = pinned ? nowIso() : null;
  await raw()
    .prepare("UPDATE chat_messages SET pinned_at = ?, pinned_by = ? WHERE id = ?")
    .bind(at, pinned ? ctx.user.id : null, row.id)
    .run();
  later(publishToRoom(room.id, { t: "pin", id: row.id, pinnedAt: at }));
  return at;
}

/** Moves your read marker forward (never back), up to the newest message. */
export async function markRead(ctx: ChatCtx, roomId: string, seq: number): Promise<number> {
  const result = await first<{ last_read_seq: number }>(
    `UPDATE chat_members SET last_read_seq = MAX(last_read_seq, MIN(?, (SELECT last_seq FROM chat_rooms WHERE id = ?)))
      WHERE room_id = ? AND user_id = ? RETURNING last_read_seq`,
    [Math.max(0, Math.floor(seq)), roomId, roomId, ctx.user.id],
  );
  return result?.last_read_seq ?? 0;
}

/** Marks a room unread from a message on (the "Mark unread" in a message's menu). */
export async function markUnreadFrom(ctx: ChatCtx, roomId: string, seq: number): Promise<void> {
  await raw()
    .prepare("UPDATE chat_members SET last_read_seq = ? WHERE room_id = ? AND user_id = ?")
    .bind(Math.max(0, Math.floor(seq) - 1), roomId, ctx.user.id)
    .run();
}

// ---------------------------------------------------------------------------------------------
// Search

/**
 * Full-text search over the rooms this person can read: by default their rooms and every public
 * channel whose gates they pass (`scope: "joined"` keeps to their own). Visibility is settled
 * first and goes into the FTS query itself, so rooms they can't read never take up places in
 * the results. Filters: one room, one author, channels or people, a date range; newest or best
 * match first; paged with `offset`.
 */
export async function searchMessages(
  ctx: ChatCtx,
  query: string,
  opts: ChatSearchOptions = {},
): Promise<{ hits: ChatSearchHit[]; more: boolean } & ChatDirectory> {
  const empty = { hits: [], more: false, people: {}, agents: {} };
  const words = ftsQuery(query);
  if (!words && !opts.authorId) return empty;
  const limit = Math.max(1, Math.min(50, Math.trunc(opts.limit ?? 25)));
  const offset = Math.max(0, Math.min(CHAT_SEARCH_MAX_OFFSET, Math.trunc(opts.offset ?? 0)));
  const want = offset + limit + 1;
  const best = opts.sort === "best" && !!words;

  const where = ["r.workspace_id = ?"];
  const args: unknown[] = [ctx.user.id, ctx.workspaceId];
  if (opts.roomId) {
    where.push("r.id = ?");
    args.push(opts.roomId);
  }
  if (opts.kind === "channels") where.push("r.kind = 'channel'");
  if (opts.kind === "people") where.push("r.kind <> 'channel'");
  const rooms = await all<RoomRow & { member: number | null }>(
    `SELECT ${ROOM_COLUMNS},
            (SELECT 1 FROM chat_members m WHERE m.room_id = r.id AND m.user_id = ?) AS member
       FROM chat_rooms r WHERE ${where.join(" AND ")}`,
    args,
  );
  const cache: GateCache = new Map();
  const visible = new Map<string, RoomRow & { member: number | null }>();
  for (const r of rooms) {
    if (opts.scope === "joined" && !r.member) continue;
    const access = await roomAccess(
      ctx,
      r,
      r.member
        ? {
            role: "member",
            last_read_seq: 0,
            notify: "all",
            hidden: 0,
            joined_at: "",
            background_json: null,
          }
        : null,
      cache,
    );
    if (access.see) visible.set(r.id, r);
  }
  if (!visible.size) return empty;

  const filters: string[] = ["m.deleted_at IS NULL"];
  const filterArgs: unknown[] = [];
  if (opts.authorId) {
    filters.push("m.author_id = ? AND m.agent_id IS NULL");
    filterArgs.push(opts.authorId);
  }
  const after = dayBound(opts.after);
  const before = dayBound(opts.before, true);
  if (after) {
    filters.push("m.created_at >= ?");
    filterArgs.push(after);
  }
  if (before) {
    filters.push("m.created_at < ?");
    filterArgs.push(before);
  }

  type Row = MessageRow & { snippet: string | null; score: number };
  const rows: Row[] = [];
  const ids = [...visible.keys()];
  if (words) {
    // Only the body counts towards the score (ws and room are filters, weighted 0).
    for (const part of chunked(ids, CHAT_SEARCH_ROOMS_PER_QUERY)) {
      rows.push(
        ...(await all<Row>(
          `SELECT ${MESSAGE_COLUMNS}, snippet(chat_fts, 2, char(1), char(2), '…', 18) AS snippet,
                  bm25(chat_fts, 0, 0, 1) AS score
             FROM chat_fts JOIN chat_messages m ON m.search_rowid = chat_fts.rowid
            WHERE chat_fts MATCH ? AND ${filters.join(" AND ")}
            ORDER BY ${best ? "score, m.created_at DESC" : "m.created_at DESC"} LIMIT ?`,
          [ftsMatch(ctx.workspaceId, words, part), ...filterArgs, want],
        )),
      );
    }
  } else {
    for (const part of chunked(ids, Math.min(CHAT_SEARCH_ROOMS_PER_QUERY, 80))) {
      rows.push(
        ...(await all<Row>(
          `SELECT ${MESSAGE_COLUMNS}, NULL AS snippet, 0 AS score FROM chat_messages m
            WHERE m.room_id IN (${placeholders(part)}) AND m.kind = 'text' AND ${filters.join(" AND ")}
            ORDER BY m.created_at DESC LIMIT ?`,
          [...part, ...filterArgs, want],
        )),
      );
    }
  }
  const newest = (a: Row, b: Row) =>
    b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id);
  rows.sort(best ? (a, b) => a.score - b.score || newest(a, b) : newest);
  const kept = rows.slice(offset, offset + limit);
  const hydrated = await hydrate(ctx.workspaceId, kept);
  const hits = hydrated.messages.map((message, i): ChatSearchHit => {
    const room = visible.get(message.roomId)!;
    return {
      message,
      room: { id: room.id, kind: room.kind, name: room.name, joined: !!room.member },
      snippet: kept[i]?.snippet ?? excerpt(message.body, 200),
    };
  });
  return {
    hits,
    more: rows.length > offset + limit,
    people: hydrated.people,
    agents: hydrated.agents,
  };
}

// ---------------------------------------------------------------------------------------------
// Membership rows, shared with rooms.ts (kept here so posting can join without a cycle).

export async function joinRoomRow(
  room: Pick<RoomRow, "id" | "last_seq">,
  userId: string,
  role: "owner" | "member",
): Promise<void> {
  await raw()
    .prepare(
      "INSERT OR IGNORE INTO chat_members (room_id, user_id, role, joined_at, last_read_seq) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(room.id, userId, role, nowIso(), room.last_seq)
    .run();
}

export type { ChatAgent, ChatPerson };

/** For unit tests only. */
export const _test = { pingsFor };
