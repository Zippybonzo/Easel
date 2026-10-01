CREATE TABLE `__new_workspace_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`discord_guild_id` text,
	`guild_name` text,
	`guild_icon` text,
	`requested_by` text NOT NULL,
	`requester_relation` text,
	`requested_name` text NOT NULL,
	`requested_slug` text NOT NULL,
	`message` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`reviewed_by` text,
	`reviewed_at` text,
	`review_note` text,
	`workspace_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_workspace_requests`("id", "discord_guild_id", "guild_name", "guild_icon", "requested_by", "requester_relation", "requested_name", "requested_slug", "message", "status", "reviewed_by", "reviewed_at", "review_note", "workspace_id", "created_at", "updated_at") SELECT "id", "discord_guild_id", "guild_name", "guild_icon", "requested_by", "requester_relation", "requested_name", "requested_slug", "message", "status", "reviewed_by", "reviewed_at", "review_note", "workspace_id", "created_at", "updated_at" FROM `workspace_requests`;--> statement-breakpoint
DROP TABLE `workspace_requests`;--> statement-breakpoint
ALTER TABLE `__new_workspace_requests` RENAME TO `workspace_requests`;--> statement-breakpoint
CREATE UNIQUE INDEX `workspace_requests_pending_uq` ON `workspace_requests` (`discord_guild_id`) WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX `workspace_requests_status_idx` ON `workspace_requests` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `workspace_requests_user_idx` ON `workspace_requests` (`requested_by`,`created_at`);