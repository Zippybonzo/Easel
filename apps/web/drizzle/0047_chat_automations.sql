-- Slackbot-style automations in Easel Chat: keyword rules that answer with fixed text or an AI
-- reply, for everyone or only for whoever set them off. `room_id` NULL watches every channel.
CREATE TABLE `chat_automations` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`room_id` text,
	`name` text NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`keywords_json` text NOT NULL,
	`match_mode` text DEFAULT 'word' NOT NULL,
	`reply_mode` text DEFAULT 'text' NOT NULL,
	`visibility` text DEFAULT 'public' NOT NULL,
	`reply_text` text DEFAULT '' NOT NULL,
	`ai_prompt` text DEFAULT '' NOT NULL,
	`cooldown_seconds` integer DEFAULT 60 NOT NULL,
	`run_count` integer DEFAULT 0 NOT NULL,
	`last_run_at` text,
	`last_error` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `chat_automations_ws_idx` ON `chat_automations` (`workspace_id`, `enabled`);
--> statement-breakpoint
CREATE INDEX `chat_automations_room_idx` ON `chat_automations` (`room_id`);
--> statement-breakpoint
-- Private answers ("only you can see this"). They are not messages: no sequence number, so they
-- never count as unread for anyone else. Rows older than a day are swept when a new one is written.
CREATE TABLE `chat_whispers` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`room_id` text NOT NULL,
	`user_id` text NOT NULL,
	`automation_id` text,
	`after_seq` integer NOT NULL,
	`reply_to_id` text,
	`body` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `chat_whispers_room_user_idx` ON `chat_whispers` (`room_id`, `user_id`, `created_at`);
