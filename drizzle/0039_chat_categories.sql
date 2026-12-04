-- Channel categories, Discord style: a workspace's own headings that group its channels in the
-- sidebar, Browse channels and Easel Chat's home. Admins arrange them; a channel's managers
-- choose which one it sits under. A channel with no category sits above them all.
CREATE TABLE `chat_categories` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`name` text NOT NULL,
	-- Order in the workspace, 0 first.
	`position` integer DEFAULT 0 NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `chat_categories_ws_idx` ON `chat_categories` (`workspace_id`,`position`);
--> statement-breakpoint
ALTER TABLE `chat_rooms` ADD `category_id` text;
