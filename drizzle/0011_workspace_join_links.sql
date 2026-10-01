CREATE TABLE `workspace_join_links` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`token` text NOT NULL,
	`created_by` text NOT NULL,
	`max_uses` integer,
	`uses` integer DEFAULT 0 NOT NULL,
	`expires_at` text,
	`revoked_at` text,
	`last_used_at` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workspace_join_links_token_uq` ON `workspace_join_links` (`token`);--> statement-breakpoint
CREATE INDEX `workspace_join_links_ws_idx` ON `workspace_join_links` (`workspace_id`,`created_at`);