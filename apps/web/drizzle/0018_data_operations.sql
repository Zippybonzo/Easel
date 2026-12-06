CREATE TABLE `data_operations` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`database_id` text NOT NULL,
	`name` text NOT NULL,
	`spec_json` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`last_run_at` text
);
--> statement-breakpoint
CREATE INDEX `data_operations_db_idx` ON `data_operations` (`workspace_id`,`database_id`);--> statement-breakpoint
CREATE TABLE `data_operation_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`database_id` text NOT NULL,
	`operation_id` text,
	`spec_json` text NOT NULL,
	`status` text NOT NULL,
	`total` integer DEFAULT 0 NOT NULL,
	`processed` integer DEFAULT 0 NOT NULL,
	`rows_changed` integer DEFAULT 0 NOT NULL,
	`cells_changed` integer DEFAULT 0 NOT NULL,
	`created_count` integer DEFAULT 0 NOT NULL,
	`cursor` text,
	`error` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`finished_at` text
);
--> statement-breakpoint
CREATE INDEX `data_operation_runs_db_idx` ON `data_operation_runs` (`workspace_id`,`database_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `data_operation_cells` (
	`run_id` text NOT NULL,
	`page_id` text NOT NULL,
	`property_id` text NOT NULL,
	`database_id` text NOT NULL,
	`before_json` text,
	`after_json` text,
	`reverted` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`run_id`, `page_id`, `property_id`)
);
