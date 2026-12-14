-- Stickers in Easel Chat: a workspace's own pictures that anyone can send as a message, like
-- Discord's. One row per sticker; the picture is an ordinary upload (`file_id`), kept alive by a
-- workspace file ref, and a message carries `<sticker:FILEID>`.
CREATE TABLE `workspace_stickers` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`name` text NOT NULL,
	`file_id` text NOT NULL,
	`created_by` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workspace_stickers_name_uq` ON `workspace_stickers` (`workspace_id`,`name`);
--> statement-breakpoint
CREATE INDEX `workspace_stickers_file_idx` ON `workspace_stickers` (`file_id`);
