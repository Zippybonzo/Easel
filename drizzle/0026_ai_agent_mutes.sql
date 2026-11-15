-- A person silencing a custom agent: it can still answer when asked, but it no longer starts
-- conversations with them or notifies them. One tiny row per (person, agent).
CREATE TABLE `ai_agent_mutes` (
	`user_id` text NOT NULL,
	`agent_id` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `agent_id`)
);
--> statement-breakpoint
CREATE INDEX `ai_agent_mutes_agent_idx` ON `ai_agent_mutes` (`agent_id`);
