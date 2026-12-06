CREATE TABLE `page_reminders` (
	`page_id` text NOT NULL,
	`block_id` text NOT NULL,
	`mention_key` text NOT NULL,
	`user_id` text NOT NULL,
	`remind_at` text NOT NULL,
	`workspace_id` text NOT NULL,
	`sent_at` text,
	PRIMARY KEY(`page_id`, `mention_key`)
);
--> statement-breakpoint
CREATE INDEX `page_reminders_due_idx` ON `page_reminders` (`sent_at`,`remind_at`);--> statement-breakpoint
CREATE INDEX `page_reminders_ws_idx` ON `page_reminders` (`workspace_id`);