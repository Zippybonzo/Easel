-- HTTP fallback for page collaboration (browsers whose network blocks WebSockets).
-- Saves the Worker made while the page's Durable Object slept; the object folds them into its
-- document when it next loads and deletes them with its next snapshot.
CREATE TABLE `page_http_updates` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`page_id` text NOT NULL,
	`bytes` blob NOT NULL,
	`user_id` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `page_http_updates_page_idx` ON `page_http_updates` (`page_id`,`seq`);
--> statement-breakpoint
-- What the Worker's save path last wrote for a page, so unchanged derived rows are skipped.
CREATE TABLE `page_http_state` (
	`page_id` text PRIMARY KEY NOT NULL,
	`text_hash` text,
	`block_hash` text,
	`reminders_hash` text,
	`version_at` integer DEFAULT 0 NOT NULL,
	`doc_at` text
);
--> statement-breakpoint
-- HTTP clients currently on a page (renewed about once a minute), so the Worker can tell
-- whether anyone else is there without waking the page's object.
CREATE TABLE `http_presence` (
	`scope` text NOT NULL,
	`client_id` integer NOT NULL,
	`user_id` text NOT NULL,
	`seen_at` integer NOT NULL,
	PRIMARY KEY(`scope`, `client_id`)
);
--> statement-breakpoint
-- Shared rooms (databases, bases) seen over HTTP: a counter bumped by each published write while
-- an HTTP client is in the room, which it polls instead of receiving deltas.
CREATE TABLE `room_revs` (
	`room_id` text PRIMARY KEY NOT NULL,
	`rev` integer DEFAULT 0 NOT NULL
);
