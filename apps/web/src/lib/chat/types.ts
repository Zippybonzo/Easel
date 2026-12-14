/**
 * Easel Chat's shapes, shared by the server (src/server/chat) and the client (src/ui/chat).
 * See docs/chat.md for the model.
 */

import type { ChessGame } from "../chess/types";
import type { PersonStatus } from "../profile";
import type { BackgroundSource, ChatBackground } from "./background";

export type ChatRoomKind = "channel" | "group" | "dm";
export type ChatVisibility = "public" | "private";
export type ChatPostPolicy = "everyone" | "admins";
export type ChatNotify = "all" | "mentions" | "none";
export type ChatMinRole = "member" | "admin";
export type ChatTeamspaceLevel = "view" | "comment" | "edit" | "full";

export type ChatPerson = {
  id: string;
  name: string;
  /** In this workspace: their picture here if they set one, else their usual one. */
  avatarUrl: string | null;
  color: string;
  /** What they are up to, while it hasn't run out. */
  status?: PersonStatus | null;
  /** Their profile colours, if they chose any. */
  accent?: string | null;
  accent2?: string | null;
};

export type ChatAgent = { id: string; name: string; icon: string | null };

/** A heading that groups a workspace's channels (Discord's categories), in `position` order. */
export type ChatCategory = { id: string; name: string; position: number };

/** One room as the sidebar, the switcher and the room header see it, for one person. */
export type ChatRoomSummary = {
  id: string;
  kind: ChatRoomKind;
  /** A channel's name; a group's name if it has one. DMs and unnamed groups use `members`. */
  name: string | null;
  topic: string | null;
  icon: string | null;
  visibility: ChatVisibility;
  minRole: ChatMinRole;
  teamspaceId: string | null;
  teamspaceLevel: ChatTeamspaceLevel | null;
  postPolicy: ChatPostPolicy;
  /** Channels: the category it sits under, or null for none. */
  categoryId: string | null;
  /** For DMs and groups: the other people (not you), at most eight. */
  members: ChatPerson[];
  memberCount: number;
  /** Whether you are a member. A public channel you have not joined can still be opened. */
  joined: boolean;
  notify: ChatNotify;
  hidden: boolean;
  /** The backdrop you see: your own choice if you made one, otherwise the conversation's. */
  background: ChatBackground | null;
  /** Where `background` comes from; "own" with a null background means you chose none. */
  backgroundSource: BackgroundSource;
  /** The conversation's own backdrop, the one everyone without a choice of their own sees. */
  sharedBackground: ChatBackground | null;
  /** Whether you may set the conversation's backdrop for everyone. */
  canShareBackground: boolean;
  lastSeq: number;
  lastReadSeq: number;
  lastMessageAt: string | null;
  unread: number;
  mentions: number;
  canPost: boolean;
  canManage: boolean;
  agents: string[];
  createdAt: string;
  /** Only when one room is asked for: agents working on a reply, and the message each answers. */
  thinking?: ChatThinking[];
};

export type ChatReaction = { emoji: string; count: number; users: string[] };

export type ChatReplyRef = {
  id: string;
  seq: number;
  authorId: string;
  agentId: string | null;
  /** A one-line excerpt; empty when the message was deleted. */
  excerpt: string;
  deleted: boolean;
  /** The reply pinged its author (on unless the replier turned it off). */
  ping?: boolean;
};

export type ChatMessage = {
  id: string;
  roomId: string;
  seq: number;
  authorId: string;
  agentId: string | null;
  kind: "text" | "system";
  body: string;
  replyTo: ChatReplyRef | null;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  pinnedAt: string | null;
  reactions: ChatReaction[];
};

/** What a page of messages comes with: everyone and every agent they name. */
export type ChatDirectory = {
  people: Record<string, ChatPerson>;
  agents: Record<string, ChatAgent>;
};

export type ChatMessagesPage = ChatDirectory & {
  messages: ChatMessage[];
  /** More older messages exist before the first one. */
  hasOlder: boolean;
  /** More newer messages exist after the last one (a page loaded around an old message). */
  hasNewer: boolean;
};

export type ChatSearchHit = {
  message: ChatMessage;
  /** `joined`: whether the searcher is in the room (a public channel may be found without). */
  room: { id: string; kind: ChatRoomKind; name: string | null; joined?: boolean };
  /** The body with \u0001…\u0002 around the matched words. */
  snippet: string;
};

/**
 * Live events. Over a room's socket (`ChatRoom` object) everything about the room; over the
 * workspace's unread stream (`ChatHub`, WebSocket) only "something new in room X" for its members.
 */
export type ChatRoomEvent =
  | ({ t: "message"; message: ChatMessage } & Partial<ChatDirectory>)
  | { t: "edit"; message: ChatMessage }
  | { t: "delete"; id: string; seq: number }
  | { t: "reactions"; id: string; reactions: ChatReaction[] }
  | { t: "pin"; id: string; pinnedAt: string | null }
  | { t: "room" }
  | {
      t: "agent";
      agentId: string;
      state: "thinking" | "done";
      replyTo: string | null;
      /** What it is doing right now, while it works ("Searching the workspace for …"). */
      activity?: string;
    }
  | { t: "typing"; userId: string }
  | { t: "peers"; users: string[] }
  /** An activity changed (a chess game moved, was accepted, ended): its card redraws. */
  | { t: "chess"; game: ChessGame; people: Record<string, ChatPerson> };

export type ChatHubEvent =
  | {
      t: "unread";
      roomId: string;
      seq: number;
      /** Set when this member was mentioned, or the room is a DM or group. */
      ping: boolean;
      /** Only on a ping, for the in-app toast: who wrote, and the first line. */
      from?: string;
      preview?: string;
    }
  | { t: "rooms" }
  /** It is this member's move in a chess game: a toast, and a desktop notification if away. */
  | {
      t: "turn";
      roomId: string;
      gameId: string;
      messageId: string | null;
      from: string;
      san: string | null;
    };

export const CHAT_BODY_MAX = 4000;
export const CHAT_GROUP_MAX = 10;
export const CHANNEL_NAME_MAX = 60;
export const CHAT_TOPIC_MAX = 250;
export const CHAT_PAGE_SIZE = 50;
export const CHAT_CATEGORY_NAME_MAX = 40;
export const CHAT_CATEGORIES_MAX = 50;
/** The quick reactions offered on hover, Discord style. */
export const QUICK_REACTIONS = ["👍", "❤️", "😂", "🎉", "👀", "🙏"] as const;

/** An agent working on a reply, and what it is doing at the moment. */
export type ChatThinking = { agentId: string; replyTo: string; activity?: string | null };
