-- AI, through OpenRouter. Off everywhere until a platform admin turns it on for a workspace:
-- no row in `workspace_ai` means no AI. See docs/ai.md.
CREATE TABLE `workspace_ai` (
	`workspace_id` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT 0 NOT NULL,
	`models_json` text DEFAULT '[]' NOT NULL,
	`monthly_budget_micros` integer,
	`caps_json` text DEFAULT '{}' NOT NULL,
	`settings_json` text DEFAULT '{}' NOT NULL,
	`granted_by` text,
	`granted_at` text,
	`updated_by` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ai_usage_daily` (
	`workspace_id` text NOT NULL,
	`day` text NOT NULL,
	`kind` text NOT NULL,
	`model` text NOT NULL,
	`user_id` text DEFAULT '' NOT NULL,
	`agent_id` text DEFAULT '' NOT NULL,
	`requests` integer DEFAULT 0 NOT NULL,
	`prompt_tokens` integer DEFAULT 0 NOT NULL,
	`completion_tokens` integer DEFAULT 0 NOT NULL,
	`cached_tokens` integer DEFAULT 0 NOT NULL,
	`cost_micros` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`workspace_id`, `day`, `kind`, `model`, `user_id`, `agent_id`)
);
--> statement-breakpoint
CREATE INDEX `ai_usage_day_idx` ON `ai_usage_daily` (`day`);
--> statement-breakpoint
CREATE TABLE `ai_threads` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`agent_id` text,
	`kind` text DEFAULT 'chat' NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`page_id` text,
	`model` text,
	`archived` integer DEFAULT 0 NOT NULL,
	`last_message_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ai_threads_user_idx` ON `ai_threads` (`workspace_id`,`user_id`,`archived`,`last_message_at`);
--> statement-breakpoint
CREATE INDEX `ai_threads_agent_idx` ON `ai_threads` (`agent_id`,`last_message_at`);
--> statement-breakpoint
CREATE TABLE `ai_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`thread_id` text NOT NULL,
	`workspace_id` text NOT NULL,
	`role` text NOT NULL,
	`parts_json` text NOT NULL,
	`context_json` text,
	`model` text,
	`run_id` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ai_messages_thread_idx` ON `ai_messages` (`thread_id`,`id`);
--> statement-breakpoint
CREATE TABLE `ai_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`thread_id` text,
	`agent_id` text,
	`user_id` text,
	`parent_run_id` text,
	`trigger` text NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`model` text NOT NULL,
	`steps` integer DEFAULT 0 NOT NULL,
	`prompt_tokens` integer DEFAULT 0 NOT NULL,
	`completion_tokens` integer DEFAULT 0 NOT NULL,
	`cost_micros` integer DEFAULT 0 NOT NULL,
	`summary` text,
	`error` text,
	`started_at` text NOT NULL,
	`finished_at` text
);
--> statement-breakpoint
CREATE INDEX `ai_runs_ws_idx` ON `ai_runs` (`workspace_id`,`started_at`);
--> statement-breakpoint
CREATE INDEX `ai_runs_agent_idx` ON `ai_runs` (`agent_id`,`started_at`);
--> statement-breakpoint
CREATE TABLE `ai_actions` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`run_id` text,
	`user_id` text,
	`agent_id` text,
	`tool` text NOT NULL,
	`kind` text NOT NULL,
	`target_type` text,
	`target_id` text,
	`summary` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ai_actions_ws_idx` ON `ai_actions` (`workspace_id`,`created_at`);
--> statement-breakpoint
CREATE INDEX `ai_actions_run_idx` ON `ai_actions` (`run_id`);
--> statement-breakpoint
CREATE TABLE `ai_agents` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`icon` text,
	`instructions` text DEFAULT '' NOT NULL,
	`model` text,
	`config_json` text NOT NULL,
	`triggers_json` text DEFAULT '[]' NOT NULL,
	`visibility` text DEFAULT 'workspace' NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`next_run_at` text,
	`webhook_token_hash` text,
	`created_by` text NOT NULL,
	`archived` integer DEFAULT 0 NOT NULL,
	`last_run_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ai_agents_ws_idx` ON `ai_agents` (`workspace_id`,`archived`);
--> statement-breakpoint
CREATE INDEX `ai_agents_due_idx` ON `ai_agents` (`next_run_at`) WHERE next_run_at IS NOT NULL;
--> statement-breakpoint
CREATE INDEX `ai_agents_hook_idx` ON `ai_agents` (`webhook_token_hash`) WHERE webhook_token_hash IS NOT NULL;
--> statement-breakpoint
CREATE TABLE `ai_skills` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`owner_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`instructions` text NOT NULL,
	`icon` text,
	`shared` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ai_skills_ws_idx` ON `ai_skills` (`workspace_id`,`shared`);
--> statement-breakpoint
CREATE INDEX `ai_skills_owner_idx` ON `ai_skills` (`owner_id`);
--> statement-breakpoint
CREATE TABLE `ai_connections` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`owner_id` text,
	`kind` text NOT NULL,
	`preset` text,
	`name` text NOT NULL,
	`url` text NOT NULL,
	`secret_enc` text,
	`config_json` text DEFAULT '{}' NOT NULL,
	`tools_json` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'unchecked' NOT NULL,
	`status_detail` text,
	`last_checked_at` text,
	`enabled` integer DEFAULT 1 NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ai_connections_ws_idx` ON `ai_connections` (`workspace_id`);
