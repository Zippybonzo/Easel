CREATE TABLE `calendar_feeds` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`database_id` text NOT NULL,
	`view_id` text NOT NULL,
	`property_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`kind` text NOT NULL,
	`created_at` text NOT NULL,
	`last_accessed_at` text,
	`revoked_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `calendar_feeds_token_uq` ON `calendar_feeds` (`token_hash`);--> statement-breakpoint
CREATE INDEX `calendar_feeds_user_idx` ON `calendar_feeds` (`workspace_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `calendar_feeds_view_idx` ON `calendar_feeds` (`view_id`);--> statement-breakpoint
CREATE INDEX `calendar_feeds_db_idx` ON `calendar_feeds` (`database_id`);