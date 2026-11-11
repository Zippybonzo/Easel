CREATE TABLE `workspace_webhooks` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`name` text NOT NULL,
	`url` text NOT NULL,
	`secret` text NOT NULL,
	`events_json` text NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`created_by` text,
	`last_delivery_at` text,
	`last_status` integer,
	`last_error` text,
	`last_event` text,
	`failure_count` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `workspace_webhooks_ws_idx` ON `workspace_webhooks` (`workspace_id`,`created_at`);
--> statement-breakpoint
CREATE TABLE `workspace_emoji` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`name` text NOT NULL,
	`file_id` text NOT NULL,
	`created_by` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workspace_emoji_name_uq` ON `workspace_emoji` (`workspace_id`,`name`);
--> statement-breakpoint
CREATE INDEX `workspace_emoji_file_idx` ON `workspace_emoji` (`file_id`);
