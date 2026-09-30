CREATE TABLE `automation_rate` (
	`workspace_id` text NOT NULL,
	`bucket` text NOT NULL,
	`runs` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`workspace_id`, `bucket`)
);
--> statement-breakpoint
CREATE TABLE `database_automations` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`database_id` text NOT NULL,
	`name` text NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`trigger_json` text NOT NULL,
	`actions_json` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`last_run_at` text,
	`run_count` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`next_run_at` text
);
--> statement-breakpoint
CREATE INDEX `database_automations_db_idx` ON `database_automations` (`database_id`,`enabled`);--> statement-breakpoint
CREATE INDEX `database_automations_ws_idx` ON `database_automations` (`workspace_id`,`database_id`);--> statement-breakpoint
CREATE INDEX `database_automations_due_idx` ON `database_automations` (`enabled`,`next_run_at`);