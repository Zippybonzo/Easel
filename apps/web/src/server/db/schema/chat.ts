import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

/**
 * Easel Chat (docs/chat.md). Rooms are channels, group conversations and DMs inside one
 * workspace; D1 holds every message, and the ChatRoom / ChatHub Durable Objects only relay.
 * Most reads and writes are plain SQL in `src/server/chat/`; these definitions keep the tables
 * visible to drizzle and to anyone reading the schema.
 */

export const chatRoomKinds = ["channel", "group", "dm"] as const;
export type ChatRoomKind = (typeof chatRoomKinds)[number];
export type ChatVisibility = "public" | "private";
export type ChatPostPolicy = "everyone" | "admins";
export type ChatNotify = "all" | "mentions" | "none";

export const chatRooms = sqliteTable(
  "chat_rooms",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    kind: text("kind").$type<ChatRoomKind>().notNull(),
    name: text("name"),
    topic: text("topic"),
    icon: text("icon"),
    visibility: text("visibility").$type<ChatVisibility>().notNull().default("public"),
    minRole: text("min_role").notNull().default("member"),
    teamspaceId: text("teamspace_id"),
    teamspaceLevel: text("teamspace_level"),
    postPolicy: text("post_policy").$type<ChatPostPolicy>().notNull().default("everyone"),
    dmKey: text("dm_key"),
    createdBy: text("created_by").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    archivedAt: text("archived_at"),
    lastSeq: integer("last_seq").notNull().default(0),
    lastMessageAt: text("last_message_at"),
    /** Channels: the category it sits under (`chat_categories`), or none. */
    categoryId: text("category_id"),
    /** A backdrop for everyone in the room (drizzle/0048); a member's own choice wins. */
    backgroundJson: text("background_json"),
  },
  (t) => [
    index("chat_rooms_ws_idx").on(t.workspaceId, t.kind),
    uniqueIndex("chat_rooms_dm_uq").on(t.workspaceId, t.dmKey).where(sql`dm_key IS NOT NULL`),
  ],
);

/** A workspace's channel categories (drizzle/0039), in `position` order. */
export const chatCategories = sqliteTable(
  "chat_categories",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    createdBy: text("created_by").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [index("chat_categories_ws_idx").on(t.workspaceId, t.position)],
);

export const chatMembers = sqliteTable(
  "chat_members",
  {
    roomId: text("room_id").notNull(),
    userId: text("user_id").notNull(),
    role: text("role").$type<"owner" | "member">().notNull().default("member"),
    joinedAt: text("joined_at").notNull(),
    lastReadSeq: integer("last_read_seq").notNull().default(0),
    notify: text("notify").$type<ChatNotify>().notNull().default("all"),
    hidden: integer("hidden").notNull().default(0),
    /** This person's own backdrop for the room (drizzle/0045): JSON, see `lib/chat/background`. */
    backgroundJson: text("background_json"),
  },
  (t) => [
    primaryKey({ columns: [t.roomId, t.userId] }),
    index("chat_members_user_idx").on(t.userId, t.roomId),
  ],
);

export const chatMessages = sqliteTable(
  "chat_messages",
  {
    id: text("id").primaryKey(),
    roomId: text("room_id").notNull(),
    seq: integer("seq").notNull(),
    authorId: text("author_id").notNull(),
    agentId: text("agent_id"),
    kind: text("kind").$type<"text" | "system">().notNull().default("text"),
    body: text("body").notNull(),
    replyToId: text("reply_to_id"),
    /** The reply pinged whoever it answers (woke the agent, if it answers one). */
    replyPing: integer("reply_ping").notNull().default(1),
    createdAt: text("created_at").notNull(),
    editedAt: text("edited_at"),
    deletedAt: text("deleted_at"),
    pinnedAt: text("pinned_at"),
    pinnedBy: text("pinned_by"),
    searchRowid: integer("search_rowid"),
  },
  (t) => [uniqueIndex("chat_messages_room_seq_uq").on(t.roomId, t.seq)],
);

/** Images shown in a message (drizzle/0040): readable by whoever can read the room. */
export const chatFiles = sqliteTable(
  "chat_files",
  {
    messageId: text("message_id").notNull(),
    fileId: text("file_id").notNull(),
    roomId: text("room_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.messageId, t.fileId] }),
    index("chat_files_file_idx").on(t.fileId),
  ],
);

export const chatReactions = sqliteTable(
  "chat_reactions",
  {
    messageId: text("message_id").notNull(),
    userId: text("user_id").notNull(),
    emoji: text("emoji").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.userId, t.emoji] })],
);

export const chatMentions = sqliteTable(
  "chat_mentions",
  {
    userId: text("user_id").notNull(),
    messageId: text("message_id").notNull(),
    roomId: text("room_id").notNull(),
    seq: integer("seq").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.messageId] }),
    index("chat_mentions_room_idx").on(t.userId, t.roomId, t.seq),
  ],
);

export const chatRoomAgents = sqliteTable(
  "chat_room_agents",
  {
    roomId: text("room_id").notNull(),
    agentId: text("agent_id").notNull(),
    addedBy: text("added_by").notNull(),
    addedAt: text("added_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.roomId, t.agentId] })],
);

/** Agents working on a reply, so a room opened mid-answer shows them thinking. */
export const chatAgentRuns = sqliteTable(
  "chat_agent_runs",
  {
    roomId: text("room_id").notNull(),
    agentId: text("agent_id").notNull(),
    replyTo: text("reply_to").notNull(),
    startedAt: text("started_at").notNull(),
    /** What it is doing right now ("Searching the workspace for “Q3”"), while it works. */
    activity: text("activity"),
  },
  (t) => [primaryKey({ columns: [t.roomId, t.agentId, t.replyTo] })],
);

export const chatLive = sqliteTable(
  "chat_live",
  {
    workspaceId: text("workspace_id").notNull(),
    userId: text("user_id").notNull(),
    since: text("since").notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })],
);

/** Keyword rules that answer in a conversation (src/server/chat/automations.ts). */
export const chatAutomations = sqliteTable(
  "chat_automations",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    /** The one room it watches; null watches every channel. */
    roomId: text("room_id"),
    name: text("name").notNull(),
    enabled: integer("enabled").notNull().default(1),
    /** A rule for every conversation (room_id NULL) that also watches DMs and groups. */
    includeDms: integer("include_dms").notNull().default(0),
    keywordsJson: text("keywords_json").notNull(),
    matchMode: text("match_mode").notNull().default("word"),
    replyMode: text("reply_mode").notNull().default("text"),
    visibility: text("visibility").notNull().default("public"),
    replyText: text("reply_text").notNull().default(""),
    aiPrompt: text("ai_prompt").notNull().default(""),
    cooldownSeconds: integer("cooldown_seconds").notNull().default(60),
    runCount: integer("run_count").notNull().default(0),
    lastRunAt: text("last_run_at"),
    lastError: text("last_error"),
    createdBy: text("created_by").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    index("chat_automations_ws_idx").on(t.workspaceId, t.enabled),
    index("chat_automations_room_idx").on(t.roomId),
  ],
);

/** Private answers from automations: shown only to their asker, not messages. */
export const chatWhispers = sqliteTable(
  "chat_whispers",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    roomId: text("room_id").notNull(),
    userId: text("user_id").notNull(),
    automationId: text("automation_id"),
    afterSeq: integer("after_seq").notNull(),
    replyToId: text("reply_to_id"),
    body: text("body").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("chat_whispers_room_user_idx").on(t.roomId, t.userId, t.createdAt)],
);

/** Chess games played in chat rooms (drizzle/0046, src/server/chat/chess.ts). */
export const chessGames = sqliteTable(
  "chess_games",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    roomId: text("room_id").notNull(),
    messageId: text("message_id"),
    challengerId: text("challenger_id").notNull(),
    /** Who the challenge is for; null is an open challenge anyone in the room may take. */
    opponentId: text("opponent_id"),
    challengerColor: text("challenger_color").notNull(),
    rated: integer("rated").notNull().default(1),
    status: text("status").notNull().default("pending"),
    whiteId: text("white_id"),
    blackId: text("black_id"),
    fen: text("fen").notNull(),
    /** Moves so far in SAN, space separated. */
    moves: text("moves").notNull().default(""),
    ply: integer("ply").notNull().default(0),
    /** Counts every change to the row; moves, offers and the result all guard on it. */
    rev: integer("rev").notNull().default(0),
    drawOfferBy: text("draw_offer_by"),
    result: text("result"),
    reason: text("reason"),
    whiteRating: integer("white_rating"),
    blackRating: integer("black_rating"),
    whiteDelta: integer("white_delta"),
    blackDelta: integer("black_delta"),
    ratingToken: text("rating_token"),
    /** drizzle/0049: null for no clock, else "fischer" or "daily". */
    clockKind: text("clock_kind"),
    clockBaseMs: integer("clock_base_ms"),
    clockIncMs: integer("clock_inc_ms"),
    whiteMs: integer("white_ms"),
    blackMs: integer("black_ms"),
    turnStartedAt: integer("turn_started_at"),
    deadlineAt: integer("deadline_at"),
    createdAt: text("created_at").notNull(),
    startedAt: text("started_at"),
    lastMoveAt: text("last_move_at"),
    finishedAt: text("finished_at"),
  },
  (t) => [
    index("chess_games_room_idx").on(t.roomId, t.createdAt),
    index("chess_games_challenger_idx").on(t.workspaceId, t.challengerId, t.status),
    index("chess_games_white_idx").on(t.workspaceId, t.whiteId, t.status),
    index("chess_games_black_idx").on(t.workspaceId, t.blackId, t.status),
  ],
);

export const chessRatings = sqliteTable(
  "chess_ratings",
  {
    workspaceId: text("workspace_id").notNull(),
    userId: text("user_id").notNull(),
    rating: integer("rating").notNull().default(1200),
    peak: integer("peak").notNull().default(1200),
    games: integer("games").notNull().default(0),
    wins: integer("wins").notNull().default(0),
    losses: integer("losses").notNull().default(0),
    draws: integer("draws").notNull().default(0),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.userId] }),
    index("chess_ratings_rank_idx").on(t.workspaceId, t.rating),
  ],
);
