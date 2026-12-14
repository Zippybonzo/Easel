-- Admin console RBAC, feature flags and A/B experiments.
-- Existing administrators keep working: they become `admin` (everything except managing admins).
ALTER TABLE `platform_admins` ADD `role` text DEFAULT 'admin' NOT NULL;
--> statement-breakpoint
CREATE TABLE `feature_flags` (
	`key` text PRIMARY KEY NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`enabled` integer DEFAULT 0 NOT NULL,
	`rollout_percent` integer DEFAULT 100 NOT NULL,
	`plan_ids` text NOT NULL,
	`workspace_ids` text NOT NULL,
	`archived_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`updated_by` text
);
--> statement-breakpoint
CREATE TABLE `experiments` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`variants_json` text NOT NULL,
	`unit` text DEFAULT 'workspace' NOT NULL,
	`plan_ids` text NOT NULL,
	`traffic_percent` integer DEFAULT 100 NOT NULL,
	`goal` text DEFAULT '' NOT NULL,
	`winner` text,
	`started_at` text,
	`ended_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`created_by` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `experiments_key_unique` ON `experiments` (`key`);
--> statement-breakpoint
CREATE INDEX `experiments_status_idx` ON `experiments` (`status`);
--> statement-breakpoint
CREATE TABLE `experiment_exposures` (
	`experiment_id` text NOT NULL,
	`unit_id` text NOT NULL,
	`variant` text NOT NULL,
	`first_seen_at` text NOT NULL,
	PRIMARY KEY(`experiment_id`, `unit_id`)
);
--> statement-breakpoint
CREATE TABLE `experiment_conversions` (
	`experiment_id` text NOT NULL,
	`unit_id` text NOT NULL,
	`event` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`experiment_id`, `unit_id`, `event`)
);
