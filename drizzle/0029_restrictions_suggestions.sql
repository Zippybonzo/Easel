-- Who may open a single base record when it is restricted (docs/permissions.md, "Restricted
-- records"). A base's records live in the base's own database, so the rule lives here, keyed by
-- base, table and record id, and every query that person makes leaves out what it hides.
-- `mode` is what everyone not in `members_json` gets: `hidden` (never returned) or `comment`
-- (shown, but only members may change or delete it).
CREATE TABLE `record_restrictions` (
	`base_id` text NOT NULL,
	`table_id` text NOT NULL,
	`record_id` integer NOT NULL,
	`mode` text NOT NULL,
	`members_json` text DEFAULT '[]' NOT NULL,
	`created_by` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`base_id`, `table_id`, `record_id`)
);
--> statement-breakpoint
-- Suggested edits (docs/suggestions.md): to a page's blocks, a database row's values, or a base
-- record's cells. `page_id` is the page they are reviewed on (the page, the database, the base).
-- `item_key` keeps one open suggestion per author and thing being changed, so typing on
-- updates a suggestion rather than piling up new ones.
CREATE TABLE `suggestions` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`page_id` text NOT NULL,
	`target` text NOT NULL,
	`op` text NOT NULL,
	`item_key` text NOT NULL,
	`target_id` text,
	`table_id` text,
	`field_id` text,
	`anchor_id` text,
	`placement` text,
	`before_json` text,
	`after_json` text,
	`author_id` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`resolved_by` text,
	`resolved_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `suggestions_page_status_idx` ON `suggestions` (`page_id`,`status`,`created_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX `suggestions_open_item_uq` ON `suggestions` (`page_id`,`author_id`,`item_key`) WHERE status = 'open';
