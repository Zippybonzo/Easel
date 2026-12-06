CREATE TABLE `workspace` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`icon_file_id` text,
	`slug` text NOT NULL,
	`settings_json` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`discord_id` text NOT NULL,
	`username` text NOT NULL,
	`global_name` text,
	`avatar_url` text,
	`email` text,
	`role` text DEFAULT 'member' NOT NULL,
	`discord_roles_json` text NOT NULL,
	`color` text NOT NULL,
	`prefs_json` text,
	`last_seen_at` text,
	`disabled` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_discord_id_uq` ON `users` (`discord_id`);--> statement-breakpoint
CREATE INDEX `users_role_idx` ON `users` (`role`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`expires_at` text NOT NULL,
	`ip_hash` text,
	`ua` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `sessions_user_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `sessions_exp_idx` ON `sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `api_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`token_hash` text NOT NULL,
	`scopes` text NOT NULL,
	`last_used_at` text,
	`revoked_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `api_tokens_hash_uq` ON `api_tokens` (`token_hash`);--> statement-breakpoint
CREATE INDEX `api_tokens_user_idx` ON `api_tokens` (`user_id`);--> statement-breakpoint
CREATE TABLE `teamspaces` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`icon` text,
	`description` text,
	`access` text DEFAULT 'open' NOT NULL,
	`default_role` text DEFAULT 'editor' NOT NULL,
	`archived` integer DEFAULT 0 NOT NULL,
	`sort_index` real DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `teamspaces_sort_idx` ON `teamspaces` (`sort_index`);--> statement-breakpoint
CREATE TABLE `teamspace_members` (
	`teamspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text DEFAULT 'editor' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`teamspace_id`, `user_id`)
);
--> statement-breakpoint
CREATE INDEX `teamspace_members_user_idx` ON `teamspace_members` (`user_id`);--> statement-breakpoint
CREATE TABLE `teamspace_discord_roles` (
	`teamspace_id` text NOT NULL,
	`discord_role_id` text NOT NULL,
	`granted_role` text DEFAULT 'editor' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`teamspace_id`, `discord_role_id`)
);
--> statement-breakpoint
CREATE TABLE `discord_role_mappings` (
	`discord_role_id` text PRIMARY KEY NOT NULL,
	`workspace_role` text NOT NULL,
	`label` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `pages` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text DEFAULT 'page' NOT NULL,
	`parent_type` text NOT NULL,
	`parent_id` text,
	`database_id` text,
	`teamspace_id` text,
	`title` text DEFAULT '' NOT NULL,
	`icon_json` text,
	`cover_json` text,
	`full_width` integer DEFAULT 0 NOT NULL,
	`small_text` integer DEFAULT 0 NOT NULL,
	`font` text DEFAULT 'default' NOT NULL,
	`locked` integer DEFAULT 0 NOT NULL,
	`sort_index` real DEFAULT 0 NOT NULL,
	`created_by` text,
	`last_edited_by` text,
	`last_edited_at` text,
	`archived` integer DEFAULT 0 NOT NULL,
	`archived_at` text,
	`archived_by` text,
	`deleted_permanently_at` text,
	`properties_cache_json` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `pages_parent_idx` ON `pages` (`parent_type`,`parent_id`,`sort_index`);--> statement-breakpoint
CREATE INDEX `pages_database_idx` ON `pages` (`database_id`);--> statement-breakpoint
CREATE INDEX `pages_teamspace_idx` ON `pages` (`teamspace_id`);--> statement-breakpoint
CREATE INDEX `pages_archived_idx` ON `pages` (`archived`);--> statement-breakpoint
CREATE INDEX `pages_edited_idx` ON `pages` (`last_edited_at`);--> statement-breakpoint
CREATE TABLE `page_documents` (
	`page_id` text PRIMARY KEY NOT NULL,
	`snapshot_json` text,
	`yjs_state` blob,
	`plain_text` text DEFAULT '' NOT NULL,
	`snapshot_version` text DEFAULT '0' NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `page_block_index` (
	`page_id` text NOT NULL,
	`block_id` text NOT NULL,
	`block_type` text NOT NULL,
	`ref_page_id` text,
	`ref_database_id` text,
	`ref_view_id` text,
	`ref_file_id` text,
	PRIMARY KEY(`page_id`, `block_id`)
);
--> statement-breakpoint
CREATE INDEX `pbi_ref_page_idx` ON `page_block_index` (`ref_page_id`);--> statement-breakpoint
CREATE INDEX `pbi_ref_db_idx` ON `page_block_index` (`ref_database_id`);--> statement-breakpoint
CREATE INDEX `pbi_ref_file_idx` ON `page_block_index` (`ref_file_id`);--> statement-breakpoint
CREATE TABLE `page_shares` (
	`page_id` text NOT NULL,
	`subject_type` text NOT NULL,
	`subject_id` text DEFAULT '' NOT NULL,
	`role` text NOT NULL,
	`inherited` integer DEFAULT 0 NOT NULL,
	`source_page_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`page_id`, `subject_type`, `subject_id`)
);
--> statement-breakpoint
CREATE INDEX `page_shares_subject_idx` ON `page_shares` (`subject_type`,`subject_id`);--> statement-breakpoint
CREATE TABLE `published_pages` (
	`page_id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`allow_search_engines` integer DEFAULT 0 NOT NULL,
	`allow_duplicate` integer DEFAULT 0 NOT NULL,
	`published_by` text,
	`published_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `published_slug_uq` ON `published_pages` (`slug`);--> statement-breakpoint
CREATE TABLE `page_favorites` (
	`user_id` text NOT NULL,
	`page_id` text NOT NULL,
	`sort_index` real DEFAULT 0 NOT NULL,
	PRIMARY KEY(`user_id`, `page_id`)
);
--> statement-breakpoint
CREATE TABLE `page_visits` (
	`user_id` text NOT NULL,
	`page_id` text NOT NULL,
	`visited_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `page_id`)
);
--> statement-breakpoint
CREATE INDEX `page_visits_recent_idx` ON `page_visits` (`user_id`,`visited_at`);--> statement-breakpoint
CREATE TABLE `access_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL,
	`user_id` text NOT NULL,
	`message` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `access_requests_page_idx` ON `access_requests` (`page_id`,`status`);--> statement-breakpoint
CREATE TABLE `databases` (
	`page_id` text PRIMARY KEY NOT NULL,
	`is_inline` integer DEFAULT 0 NOT NULL,
	`description_json` text,
	`title_property_id` text NOT NULL,
	`next_id` real DEFAULT 1 NOT NULL,
	`dep_graph_json` text,
	`time_dependent` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `properties` (
	`id` text PRIMARY KEY NOT NULL,
	`database_id` text NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`description` text,
	`config_json` text NOT NULL,
	`sort_index` real DEFAULT 0 NOT NULL,
	`hidden_by_default` integer DEFAULT 0 NOT NULL,
	`width` real,
	`deleted_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `properties_db_idx` ON `properties` (`database_id`,`sort_index`);--> statement-breakpoint
CREATE TABLE `property_values` (
	`page_id` text NOT NULL,
	`property_id` text NOT NULL,
	`value_json` text,
	`value_text` text,
	`value_number` real,
	`value_date` text,
	`value_date_end` text,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`page_id`, `property_id`)
);
--> statement-breakpoint
CREATE INDEX `pv_prop_number_idx` ON `property_values` (`property_id`,`value_number`);--> statement-breakpoint
CREATE INDEX `pv_prop_date_idx` ON `property_values` (`property_id`,`value_date`);--> statement-breakpoint
CREATE INDEX `pv_prop_text_idx` ON `property_values` (`property_id`,`value_text`);--> statement-breakpoint
CREATE INDEX `pv_prop_page_idx` ON `property_values` (`property_id`,`page_id`);--> statement-breakpoint
CREATE TABLE `relations` (
	`from_page_id` text NOT NULL,
	`from_property_id` text NOT NULL,
	`to_page_id` text NOT NULL,
	`sort_index` real DEFAULT 0 NOT NULL,
	PRIMARY KEY(`from_page_id`, `from_property_id`, `to_page_id`)
);
--> statement-breakpoint
CREATE INDEX `relations_to_idx` ON `relations` (`to_page_id`);--> statement-breakpoint
CREATE INDEX `relations_prop_idx` ON `relations` (`from_property_id`);--> statement-breakpoint
CREATE TABLE `select_options` (
	`id` text PRIMARY KEY NOT NULL,
	`property_id` text NOT NULL,
	`name` text NOT NULL,
	`color` text DEFAULT 'default' NOT NULL,
	`sort_index` real DEFAULT 0 NOT NULL,
	`group` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `select_options_prop_idx` ON `select_options` (`property_id`,`sort_index`);--> statement-breakpoint
CREATE TABLE `views` (
	`id` text PRIMARY KEY NOT NULL,
	`database_id` text NOT NULL,
	`name` text NOT NULL,
	`layout` text NOT NULL,
	`icon` text,
	`sort_index` real DEFAULT 0 NOT NULL,
	`filter_json` text,
	`sorts_json` text,
	`group_json` text,
	`sub_group_json` text,
	`visible_properties_json` text,
	`options_json` text,
	`is_default` integer DEFAULT 0 NOT NULL,
	`created_by` text,
	`locked` integer DEFAULT 0 NOT NULL,
	`owner_block_id` text,
	`owner_page_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `views_db_idx` ON `views` (`database_id`,`sort_index`);--> statement-breakpoint
CREATE INDEX `views_owner_block_idx` ON `views` (`owner_block_id`);--> statement-breakpoint
CREATE TABLE `forms` (
	`view_id` text PRIMARY KEY NOT NULL,
	`document_json` text NOT NULL,
	`settings_json` text NOT NULL,
	`public_token` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `forms_token_uq` ON `forms` (`public_token`);--> statement-breakpoint
CREATE TABLE `form_submissions` (
	`id` text PRIMARY KEY NOT NULL,
	`form_view_id` text NOT NULL,
	`page_id` text NOT NULL,
	`submitted_by` text,
	`ip_hash` text,
	`submitted_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `form_submissions_view_idx` ON `form_submissions` (`form_view_id`,`submitted_at`);--> statement-breakpoint
CREATE INDEX `form_submissions_user_idx` ON `form_submissions` (`form_view_id`,`submitted_by`);--> statement-breakpoint
CREATE TABLE `comments` (
	`id` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL,
	`thread_id` text NOT NULL,
	`parent_comment_id` text,
	`author_id` text NOT NULL,
	`body_json` text NOT NULL,
	`block_id` text,
	`mark_id` text,
	`resolved` integer DEFAULT 0 NOT NULL,
	`resolved_by` text,
	`resolved_at` text,
	`edited_at` text,
	`deleted_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `comments_page_thread_idx` ON `comments` (`page_id`,`thread_id`);--> statement-breakpoint
CREATE INDEX `comments_page_created_idx` ON `comments` (`page_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `comment_reactions` (
	`comment_id` text NOT NULL,
	`user_id` text NOT NULL,
	`emoji` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`comment_id`, `user_id`, `emoji`)
);
--> statement-breakpoint
CREATE TABLE `page_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL,
	`snapshot_json` text,
	`properties_json` text,
	`title` text,
	`icon_json` text,
	`cover_json` text,
	`plain_text` text,
	`created_by` text,
	`created_at` text NOT NULL,
	`reason` text DEFAULT 'interval' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `page_versions_page_idx` ON `page_versions` (`page_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `activity` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_id` text,
	`page_id` text,
	`database_id` text,
	`teamspace_id` text,
	`kind` text NOT NULL,
	`payload_json` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `activity_page_idx` ON `activity` (`page_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `activity_actor_idx` ON `activity` (`actor_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `activity_created_idx` ON `activity` (`created_at`);--> statement-breakpoint
CREATE TABLE `property_history` (
	`id` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL,
	`property_id` text NOT NULL,
	`old_value_json` text,
	`new_value_json` text,
	`actor_id` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `property_history_page_idx` ON `property_history` (`page_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `files` (
	`id` text PRIMARY KEY NOT NULL,
	`r2_key` text NOT NULL,
	`name` text NOT NULL,
	`mime` text NOT NULL,
	`size` real NOT NULL,
	`width` real,
	`height` real,
	`sha256` text NOT NULL,
	`uploaded_by` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`variants_json` text,
	`teamspace_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `files_r2key_uq` ON `files` (`r2_key`);--> statement-breakpoint
CREATE INDEX `files_sha_idx` ON `files` (`sha256`);--> statement-breakpoint
CREATE INDEX `files_uploader_idx` ON `files` (`uploaded_by`);--> statement-breakpoint
CREATE TABLE `file_refs` (
	`file_id` text NOT NULL,
	`ref_type` text NOT NULL,
	`ref_id` text NOT NULL,
	`page_id` text,
	`created_at` text NOT NULL,
	PRIMARY KEY(`file_id`, `ref_type`, `ref_id`)
);
--> statement-breakpoint
CREATE INDEX `file_refs_page_idx` ON `file_refs` (`page_id`);--> statement-breakpoint
CREATE INDEX `file_refs_file_idx` ON `file_refs` (`file_id`);--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`payload_json` text NOT NULL,
	`page_id` text,
	`actor_id` text,
	`read_at` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `notifications_user_idx` ON `notifications` (`user_id`,`read_at`,`created_at`);--> statement-breakpoint
CREATE TABLE `notification_prefs` (
	`user_id` text PRIMARY KEY NOT NULL,
	`prefs_json` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `jobs_dedup` (
	`key` text PRIMARY KEY NOT NULL,
	`expires_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `job_failures` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`payload_json` text NOT NULL,
	`error` text,
	`attempts` text DEFAULT '0' NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `job_failures_created_idx` ON `job_failures` (`created_at`);--> statement-breakpoint
CREATE TABLE `import_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`status` text NOT NULL,
	`progress` text DEFAULT '0' NOT NULL,
	`total` text DEFAULT '0' NOT NULL,
	`message` text,
	`result_json` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `import_jobs_user_idx` ON `import_jobs` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `search_rowmap` (
	`rowid` INTEGER PRIMARY KEY AUTOINCREMENT,
	`page_id` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `search_rowmap_page_uq` ON `search_rowmap` (`page_id`);--> statement-breakpoint
CREATE VIRTUAL TABLE `search_pages` USING fts5(title, plain_text, properties_text, tokenize='unicode61 remove_diacritics 2');
