DROP INDEX `pages_database_idx`;--> statement-breakpoint
CREATE INDEX `pages_parent_archived_idx` ON `pages` (`parent_id`,`archived`,`sort_index`);--> statement-breakpoint
CREATE INDEX `pages_db_archived_idx` ON `pages` (`database_id`,`archived`,`sort_index`,`id`);--> statement-breakpoint
CREATE INDEX `pages_private_idx` ON `pages` (`workspace_id`,`created_by`,`sort_index`) WHERE parent_type = 'workspace_private';--> statement-breakpoint
CREATE INDEX `properties_type_idx` ON `properties` (`type`);--> statement-breakpoint
PRAGMA optimize;