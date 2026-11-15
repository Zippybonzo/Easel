-- What each row's AI properties were last filled from, so a row is only sent to a model again
-- when its content has actually changed. One small row per autofilled page.
CREATE TABLE `ai_autofill_state` (
	`page_id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`database_id` text NOT NULL,
	`hash` text NOT NULL,
	`filled_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ai_autofill_state_db_idx` ON `ai_autofill_state` (`database_id`);
