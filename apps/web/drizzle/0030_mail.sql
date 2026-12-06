-- Mail (src/lib/mail/types.ts). Connected Gmail inboxes and addresses the Worker receives for,
-- threads and messages, labels (some filed by the AI), saved views, snippets, drafts and the
-- people the member has written to. All of it personal to one member of one workspace.
CREATE TABLE `mail_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`address` text NOT NULL,
	`name` text NOT NULL,
	`color` text DEFAULT 'blue' NOT NULL,
	`signature_json` text,
	`provider_ref` text,
	`refresh_token` text,
	`access_token` text,
	`access_expires_at` text,
	`sync_state` text DEFAULT 'idle' NOT NULL,
	`sync_error` text,
	`sync_started_at` text,
	`last_synced_at` text,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `mail_accounts_user_idx` ON `mail_accounts` (`workspace_id`,`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `mail_accounts_user_address_uq` ON `mail_accounts` (`workspace_id`,`user_id`,`address`);--> statement-breakpoint
CREATE UNIQUE INDEX `mail_accounts_worker_address_uq` ON `mail_accounts` (`address`) WHERE kind = 'worker';--> statement-breakpoint
CREATE TABLE `mail_threads` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`account_id` text NOT NULL,
	`external_id` text,
	`history_id` text,
	`subject` text NOT NULL,
	`subject_key` text DEFAULT '' NOT NULL,
	`snippet` text DEFAULT '' NOT NULL,
	`people_json` text NOT NULL,
	`last_message_at` text NOT NULL,
	`message_count` integer DEFAULT 1 NOT NULL,
	`unread` integer DEFAULT 0 NOT NULL,
	`starred` integer DEFAULT 0 NOT NULL,
	`in_inbox` integer DEFAULT 1 NOT NULL,
	`trashed` integer DEFAULT 0 NOT NULL,
	`spam` integer DEFAULT 0 NOT NULL,
	`has_sent` integer DEFAULT 0 NOT NULL,
	`has_attachment` integer DEFAULT 0 NOT NULL,
	`summary` text,
	`labelled_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `mail_threads_user_idx` ON `mail_threads` (`workspace_id`,`user_id`,`last_message_at`);--> statement-breakpoint
CREATE INDEX `mail_threads_account_idx` ON `mail_threads` (`account_id`,`last_message_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `mail_threads_external_uq` ON `mail_threads` (`account_id`,`external_id`);--> statement-breakpoint
CREATE INDEX `mail_threads_subject_idx` ON `mail_threads` (`account_id`,`subject_key`);--> statement-breakpoint
CREATE TABLE `mail_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`thread_id` text NOT NULL,
	`account_id` text NOT NULL,
	`external_id` text,
	`header_id` text,
	`in_reply_to` text,
	`references_json` text,
	`from_address` text NOT NULL,
	`from_name` text,
	`to_json` text NOT NULL,
	`cc_json` text NOT NULL,
	`bcc_json` text NOT NULL,
	`subject` text NOT NULL,
	`snippet` text DEFAULT '' NOT NULL,
	`text_body` text,
	`html_body` text,
	`sent_at` text NOT NULL,
	`outgoing` integer DEFAULT 0 NOT NULL,
	`unread` integer DEFAULT 0 NOT NULL,
	`attachments_json` text NOT NULL,
	`raw_key` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `mail_messages_thread_idx` ON `mail_messages` (`thread_id`,`sent_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `mail_messages_external_uq` ON `mail_messages` (`account_id`,`external_id`);--> statement-breakpoint
CREATE INDEX `mail_messages_header_idx` ON `mail_messages` (`account_id`,`header_id`);--> statement-breakpoint
CREATE TABLE `mail_labels` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`color` text DEFAULT 'gray' NOT NULL,
	`description` text,
	`auto` integer DEFAULT 0 NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mail_labels_name_uq` ON `mail_labels` (`workspace_id`,`user_id`,`name`);--> statement-breakpoint
CREATE TABLE `mail_thread_labels` (
	`thread_id` text NOT NULL,
	`label_id` text NOT NULL,
	`auto` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mail_thread_labels_pk` ON `mail_thread_labels` (`thread_id`,`label_id`);--> statement-breakpoint
CREATE INDEX `mail_thread_labels_label_idx` ON `mail_thread_labels` (`label_id`);--> statement-breakpoint
CREATE TABLE `mail_views` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`icon` text,
	`layout` text DEFAULT 'list' NOT NULL,
	`filter_json` text NOT NULL,
	`sort` text DEFAULT 'newest' NOT NULL,
	`group_by` text DEFAULT 'none' NOT NULL,
	`columns_json` text,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `mail_views_user_idx` ON `mail_views` (`workspace_id`,`user_id`,`position`);--> statement-breakpoint
CREATE TABLE `mail_snippets` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`subject` text,
	`blocks_json` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `mail_snippets_user_idx` ON `mail_snippets` (`workspace_id`,`user_id`,`position`);--> statement-breakpoint
CREATE TABLE `mail_drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`account_id` text,
	`thread_id` text,
	`reply_to_message_id` text,
	`to_json` text NOT NULL,
	`cc_json` text NOT NULL,
	`bcc_json` text NOT NULL,
	`subject` text DEFAULT '' NOT NULL,
	`blocks_json` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `mail_drafts_user_idx` ON `mail_drafts` (`workspace_id`,`user_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `mail_contacts` (
	`workspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`address` text NOT NULL,
	`name` text,
	`uses` integer DEFAULT 1 NOT NULL,
	`last_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mail_contacts_pk` ON `mail_contacts` (`workspace_id`,`user_id`,`address`);
