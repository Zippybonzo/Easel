-- Easel Chat: channels, group messages and direct messages inside a workspace (docs/chat.md).
-- D1 is the store of record; Durable Objects only relay what was written here to people who are
-- looking at the same room at the same moment.
CREATE TABLE `chat_rooms` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	-- "channel", "group" or "dm"
	`kind` text NOT NULL,
	`name` text,
	`topic` text,
	`icon` text,
	-- Channels only: "public" (anyone who passes the gates can find and join) or "private".
	`visibility` text DEFAULT 'public' NOT NULL,
	-- Gates (channels): a workspace role, and access to a teamspace at a level.
	`min_role` text DEFAULT 'member' NOT NULL,
	`teamspace_id` text,
	`teamspace_level` text,
	-- "everyone" or "admins" (an announcements channel).
	`post_policy` text DEFAULT 'everyone' NOT NULL,
	-- DMs: the two member ids, sorted and joined, so a pair has one conversation.
	`dm_key` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	`last_seq` integer DEFAULT 0 NOT NULL,
	`last_message_at` text
);
--> statement-breakpoint
CREATE INDEX `chat_rooms_ws_idx` ON `chat_rooms` (`workspace_id`,`kind`);
--> statement-breakpoint
CREATE UNIQUE INDEX `chat_rooms_dm_uq` ON `chat_rooms` (`workspace_id`,`dm_key`) WHERE dm_key IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX `chat_rooms_channel_name_uq` ON `chat_rooms` (`workspace_id`,`name`) WHERE kind = 'channel' AND archived_at IS NULL;
--> statement-breakpoint
CREATE TABLE `chat_members` (
	`room_id` text NOT NULL,
	`user_id` text NOT NULL,
	-- "owner" or "member"
	`role` text DEFAULT 'member' NOT NULL,
	`joined_at` text NOT NULL,
	`last_read_seq` integer DEFAULT 0 NOT NULL,
	-- "all", "mentions" or "none"
	`notify` text DEFAULT 'all' NOT NULL,
	-- A conversation closed from the sidebar; the next message opens it again.
	`hidden` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`room_id`, `user_id`)
);
--> statement-breakpoint
CREATE INDEX `chat_members_user_idx` ON `chat_members` (`user_id`,`room_id`);
--> statement-breakpoint
CREATE TABLE `chat_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`room_id` text NOT NULL,
	`seq` integer NOT NULL,
	`author_id` text NOT NULL,
	-- Set when an agent wrote it (on behalf of author_id, who asked): "easel" or an agent id.
	`agent_id` text,
	-- "text", or "system" (joined, renamed…)
	`kind` text DEFAULT 'text' NOT NULL,
	`body` text NOT NULL,
	`reply_to_id` text,
	`created_at` text NOT NULL,
	`edited_at` text,
	`deleted_at` text,
	`pinned_at` text,
	`pinned_by` text,
	-- This message's row in chat_fts (search), set when it is written.
	`search_rowid` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `chat_messages_room_seq_uq` ON `chat_messages` (`room_id`,`seq`);
--> statement-breakpoint
CREATE INDEX `chat_messages_search_idx` ON `chat_messages` (`search_rowid`);
--> statement-breakpoint
CREATE INDEX `chat_messages_pinned_idx` ON `chat_messages` (`room_id`,`pinned_at`) WHERE pinned_at IS NOT NULL;
--> statement-breakpoint
CREATE TABLE `chat_reactions` (
	`message_id` text NOT NULL,
	`user_id` text NOT NULL,
	`emoji` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`message_id`, `user_id`, `emoji`)
);
--> statement-breakpoint
-- Who a message mentions, for the red badges. Kept beside the read marker's seq.
CREATE TABLE `chat_mentions` (
	`user_id` text NOT NULL,
	`message_id` text NOT NULL,
	`room_id` text NOT NULL,
	`seq` integer NOT NULL,
	PRIMARY KEY(`user_id`, `message_id`)
);
--> statement-breakpoint
CREATE INDEX `chat_mentions_room_idx` ON `chat_mentions` (`user_id`,`room_id`,`seq`);
--> statement-breakpoint
-- Agents brought into a room ("easel" is Easel Agent). They answer when mentioned or replied to.
CREATE TABLE `chat_room_agents` (
	`room_id` text NOT NULL,
	`agent_id` text NOT NULL,
	`added_by` text NOT NULL,
	`added_at` text NOT NULL,
	PRIMARY KEY(`room_id`, `agent_id`)
);
--> statement-breakpoint
-- Members with a live unread stream open (the ChatHub object writes this on a member's first
-- stream and deletes it on their last), so a sender knows whom to tell without waking anything.
CREATE TABLE `chat_live` (
	`workspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`since` text NOT NULL,
	PRIMARY KEY(`workspace_id`, `user_id`)
);
--> statement-breakpoint
-- Message search; chat_messages.search_rowid points at a message's row, so an edit or delete
-- touches one row.
CREATE VIRTUAL TABLE `chat_fts` USING fts5(ws, room, body, tokenize='unicode61 remove_diacritics 2');
