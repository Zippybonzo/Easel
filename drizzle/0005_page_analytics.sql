CREATE TABLE `page_view_daily` (
	`page_id` text NOT NULL,
	`day` text NOT NULL,
	`workspace_id` text NOT NULL,
	`views` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`page_id`, `day`)
);
--> statement-breakpoint
CREATE INDEX `page_view_daily_day_idx` ON `page_view_daily` (`day`);--> statement-breakpoint
CREATE INDEX `page_view_daily_ws_idx` ON `page_view_daily` (`workspace_id`);--> statement-breakpoint
CREATE TABLE `page_viewer_daily` (
	`page_id` text NOT NULL,
	`day` text NOT NULL,
	`user_id` text NOT NULL,
	`workspace_id` text NOT NULL,
	PRIMARY KEY(`page_id`, `day`, `user_id`)
);
--> statement-breakpoint
CREATE INDEX `page_viewer_daily_day_idx` ON `page_viewer_daily` (`day`);--> statement-breakpoint
CREATE INDEX `page_viewer_daily_ws_idx` ON `page_viewer_daily` (`workspace_id`);