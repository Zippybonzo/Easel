CREATE TABLE `database_sources` (
	`container_id` text NOT NULL,
	`source_id` text NOT NULL,
	`sort_index` real DEFAULT 0 NOT NULL,
	`created_by` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`container_id`, `source_id`)
);
--> statement-breakpoint
CREATE INDEX `database_sources_source_idx` ON `database_sources` (`source_id`);--> statement-breakpoint
ALTER TABLE `databases` ADD `source_title` text;--> statement-breakpoint
ALTER TABLE `views` ADD `container_id` text;--> statement-breakpoint
CREATE INDEX `views_container_idx` ON `views` (`container_id`,`sort_index`);