-- Mail as a database (docs/mail.md): every email is a page in its owner's Mail database, mail
-- follows the person across workspaces (`mail_users`), claimed worker addresses wait for a
-- platform admin (`status`), drafts can be scheduled, and labels can be mirrored to providers.
ALTER TABLE `mail_accounts` ADD `status` text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE `mail_accounts` ADD `requested_at` text;--> statement-breakpoint
ALTER TABLE `mail_accounts` ADD `decided_by` text;--> statement-breakpoint
ALTER TABLE `mail_accounts` ADD `decided_at` text;--> statement-breakpoint
ALTER TABLE `mail_accounts` ADD `config_json` text;--> statement-breakpoint
ALTER TABLE `mail_accounts` ADD `push_expires_at` text;--> statement-breakpoint
ALTER TABLE `mail_messages` ADD `row_id` text;--> statement-breakpoint
CREATE INDEX `mail_messages_row_idx` ON `mail_messages` (`row_id`);--> statement-breakpoint
ALTER TABLE `mail_drafts` ADD `row_id` text;--> statement-breakpoint
ALTER TABLE `mail_drafts` ADD `send_at` text;--> statement-breakpoint
ALTER TABLE `mail_drafts` ADD `send_state` text;--> statement-breakpoint
ALTER TABLE `mail_drafts` ADD `send_error` text;--> statement-breakpoint
CREATE INDEX `mail_drafts_send_idx` ON `mail_drafts` (`send_state`,`send_at`);--> statement-breakpoint
CREATE TABLE `mail_users` (
	`user_id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`database_id` text,
	`props_json` text,
	`manage_addresses` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
-- Mail already set up keeps the workspace it was set up in as its home.
INSERT INTO `mail_users` (`user_id`, `workspace_id`, `created_at`, `updated_at`)
SELECT `user_id`, MIN(`workspace_id`), MIN(`created_at`), MIN(`created_at`) FROM `mail_accounts` GROUP BY `user_id`;--> statement-breakpoint
CREATE TABLE `mail_label_remote` (
	`account_id` text NOT NULL,
	`label_id` text NOT NULL,
	`remote_id` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mail_label_remote_pk` ON `mail_label_remote` (`account_id`,`label_id`);
