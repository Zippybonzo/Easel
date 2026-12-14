-- Profile customisation, custom statuses, and per-person chat backgrounds.
--
-- `user_profiles` holds two kinds of rows. The row with workspace_id = '' is a person's default
-- profile: their status, availability, bio, pronouns and colours, shown in every workspace.
-- A row with a workspace id overrides those fields in that workspace only, and is the only place
-- an avatar or banner can live (the files are uploads in that workspace, so they count against
-- its storage quota). A null field inherits from the default row.
CREATE TABLE `user_profiles` (
	`workspace_id` text DEFAULT '' NOT NULL,
	`user_id` text NOT NULL,
	`status_emoji` text,
	`status_text` text,
	`status_expires_at` text,
	`availability` text DEFAULT 'auto' NOT NULL,
	`bio` text,
	`pronouns` text,
	`accent` text,
	`accent2` text,
	`avatar_file_id` text,
	`banner_file_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`workspace_id`, `user_id`)
);
--> statement-breakpoint
CREATE INDEX `user_profiles_user_idx` ON `user_profiles` (`user_id`);
--> statement-breakpoint
-- Each person's own backdrop for a conversation: JSON, null for the plain one.
ALTER TABLE `chat_members` ADD `background_json` text;
