CREATE TABLE `base_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`base_id` text NOT NULL,
	`kind` text NOT NULL,
	`next_run_at` text NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `base_schedules_due_idx` ON `base_schedules` (`enabled`,`next_run_at`);--> statement-breakpoint
CREATE INDEX `base_schedules_base_idx` ON `base_schedules` (`base_id`);--> statement-breakpoint
CREATE TABLE `base_tokens` (
	`token` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`workspace_id` text NOT NULL,
	`base_id` text NOT NULL,
	`target_id` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `base_tokens_target_uq` ON `base_tokens` (`base_id`,`kind`,`target_id`);--> statement-breakpoint
CREATE TABLE `bases` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`name` text NOT NULL,
	`icon` text,
	`color` text,
	`storage` text NOT NULL,
	`database_id` text,
	`member_access` text DEFAULT 'edit' NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text
);
--> statement-breakpoint
CREATE INDEX `bases_ws_idx` ON `bases` (`workspace_id`,`deleted_at`);--> statement-breakpoint
CREATE TABLE `room_occupancy` (
	`room_id` text PRIMARY KEY NOT NULL,
	`since` text NOT NULL
);
