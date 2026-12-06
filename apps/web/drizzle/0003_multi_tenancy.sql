CREATE TABLE `admin_audit_log` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`actor_user_id` text,
	`actor_kind` text NOT NULL,
	`action` text NOT NULL,
	`target_type` text NOT NULL,
	`target_id` text,
	`workspace_id` text,
	`reason` text,
	`metadata_json` text NOT NULL,
	`ip_hash` text,
	`visible_to_workspace` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `admin_audit_created_idx` ON `admin_audit_log` (`created_at`);--> statement-breakpoint
CREATE INDEX `admin_audit_ws_idx` ON `admin_audit_log` (`workspace_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `admin_inspect_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_user_id` text NOT NULL,
	`actor_session_id` text NOT NULL,
	`subject_user_id` text NOT NULL,
	`workspace_id` text NOT NULL,
	`reason` text NOT NULL,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`ended_at` text,
	`pages_viewed` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `admin_inspect_actor_idx` ON `admin_inspect_sessions` (`actor_user_id`,`ended_at`);--> statement-breakpoint
CREATE INDEX `admin_inspect_ws_idx` ON `admin_inspect_sessions` (`workspace_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `platform_admins` (
	`user_id` text PRIMARY KEY NOT NULL,
	`granted_by` text,
	`granted_at` text NOT NULL,
	`note` text,
	`revoked_at` text,
	`revoked_by` text
);
--> statement-breakpoint
CREATE TABLE `workspace_invites` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`page_id` text NOT NULL,
	`role` text DEFAULT 'view' NOT NULL,
	`token_hash` text NOT NULL,
	`target_discord_id` text,
	`created_by` text NOT NULL,
	`max_uses` integer DEFAULT 1 NOT NULL,
	`uses` integer DEFAULT 0 NOT NULL,
	`expires_at` text NOT NULL,
	`revoked_at` text,
	`last_used_by` text,
	`last_used_at` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workspace_invites_token_uq` ON `workspace_invites` (`token_hash`);--> statement-breakpoint
CREATE INDEX `workspace_invites_ws_idx` ON `workspace_invites` (`workspace_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `workspace_invites_page_idx` ON `workspace_invites` (`page_id`);--> statement-breakpoint
CREATE TABLE `workspace_members` (
	`workspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`role_source` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`status_reason` text,
	`status_changed_at` text,
	`status_changed_by` text,
	`source` text NOT NULL,
	`discord_roles_json` text NOT NULL,
	`discord_nick` text,
	`invited_by` text,
	`joined_at` text NOT NULL,
	`last_active_at` text,
	`synced_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`workspace_id`, `user_id`)
);
--> statement-breakpoint
CREATE INDEX `workspace_members_user_idx` ON `workspace_members` (`user_id`,`status`);--> statement-breakpoint
CREATE INDEX `workspace_members_ws_idx` ON `workspace_members` (`workspace_id`,`status`,`role`);--> statement-breakpoint
CREATE TABLE `workspace_quotas` (
	`workspace_id` text PRIMARY KEY NOT NULL,
	`storage_bytes` integer NOT NULL,
	`per_file_bytes` integer NOT NULL,
	`max_pages` integer NOT NULL,
	`max_members` integer NOT NULL,
	`max_guests` integer NOT NULL,
	`guest_invites_per_day` integer NOT NULL,
	`exports_per_day` integer NOT NULL,
	`api_tokens_per_user` integer NOT NULL,
	`updated_by` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `workspace_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`discord_guild_id` text NOT NULL,
	`guild_name` text NOT NULL,
	`guild_icon` text,
	`requested_by` text NOT NULL,
	`requester_relation` text NOT NULL,
	`requested_name` text NOT NULL,
	`requested_slug` text NOT NULL,
	`message` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`reviewed_by` text,
	`reviewed_at` text,
	`review_note` text,
	`workspace_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workspace_requests_pending_uq` ON `workspace_requests` (`discord_guild_id`) WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX `workspace_requests_status_idx` ON `workspace_requests` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `workspace_requests_user_idx` ON `workspace_requests` (`requested_by`,`created_at`);--> statement-breakpoint
CREATE TABLE `workspace_role_mappings` (
	`workspace_id` text NOT NULL,
	`discord_role_id` text NOT NULL,
	`workspace_role` text NOT NULL,
	`label` text,
	`created_by` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`workspace_id`, `discord_role_id`)
);
--> statement-breakpoint
CREATE TABLE `workspace_usage_daily` (
	`workspace_id` text NOT NULL,
	`day` text NOT NULL,
	`pages` integer NOT NULL,
	`databases` integer NOT NULL,
	`database_rows` integer NOT NULL,
	`files` integer NOT NULL,
	`storage_bytes` integer NOT NULL,
	`doc_bytes` integer NOT NULL,
	`members` integer NOT NULL,
	`guests` integer NOT NULL,
	`active_1d` integer NOT NULL,
	`active_30d` integer NOT NULL,
	`edits` integer NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`workspace_id`, `day`)
);
--> statement-breakpoint
CREATE INDEX `workspace_usage_day_idx` ON `workspace_usage_daily` (`day`);--> statement-breakpoint
DROP INDEX `published_slug_uq`;--> statement-breakpoint
ALTER TABLE `published_pages` ADD `workspace_id` text;--> statement-breakpoint
ALTER TABLE `published_pages` ADD `legacy_slug` text;--> statement-breakpoint
CREATE UNIQUE INDEX `published_ws_slug_uq` ON `published_pages` (`workspace_id`,`slug`);--> statement-breakpoint
CREATE UNIQUE INDEX `published_legacy_slug_uq` ON `published_pages` (`legacy_slug`) WHERE legacy_slug IS NOT NULL;--> statement-breakpoint
ALTER TABLE `workspace` ADD `discord_guild_id` text;--> statement-breakpoint
ALTER TABLE `workspace` ADD `discord_guild_name` text;--> statement-breakpoint
ALTER TABLE `workspace` ADD `discord_guild_icon` text;--> statement-breakpoint
ALTER TABLE `workspace` ADD `status` text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE `workspace` ADD `status_reason` text;--> statement-breakpoint
ALTER TABLE `workspace` ADD `status_changed_at` text;--> statement-breakpoint
ALTER TABLE `workspace` ADD `status_changed_by` text;--> statement-breakpoint
ALTER TABLE `workspace` ADD `deleted_at` text;--> statement-breakpoint
ALTER TABLE `workspace` ADD `purge_after` text;--> statement-breakpoint
ALTER TABLE `workspace` ADD `is_default` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `workspace` ADD `discord_webhook_url` text;--> statement-breakpoint
ALTER TABLE `workspace` ADD `last_sync_at` text;--> statement-breakpoint
ALTER TABLE `workspace` ADD `created_by` text;--> statement-breakpoint
CREATE UNIQUE INDEX `workspace_slug_uq` ON `workspace` (`slug`);--> statement-breakpoint
CREATE UNIQUE INDEX `workspace_guild_uq` ON `workspace` (`discord_guild_id`) WHERE discord_guild_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE `api_tokens` ADD `workspace_id` text;--> statement-breakpoint
CREATE INDEX `api_tokens_ws_user_idx` ON `api_tokens` (`workspace_id`,`user_id`);--> statement-breakpoint
ALTER TABLE `users` ADD `banned_at` text;--> statement-breakpoint
ALTER TABLE `users` ADD `banned_reason` text;--> statement-breakpoint
ALTER TABLE `teamspaces` ADD `workspace_id` text;--> statement-breakpoint
CREATE INDEX `teamspaces_ws_idx` ON `teamspaces` (`workspace_id`,`sort_index`);--> statement-breakpoint
ALTER TABLE `pages` ADD `workspace_id` text;--> statement-breakpoint
CREATE INDEX `pages_ws_parent_idx` ON `pages` (`workspace_id`,`parent_type`,`parent_id`,`sort_index`);--> statement-breakpoint
CREATE INDEX `pages_ws_archived_idx` ON `pages` (`workspace_id`,`archived`,`archived_at`);--> statement-breakpoint
CREATE INDEX `pages_ws_kind_idx` ON `pages` (`workspace_id`,`kind`,`archived`);--> statement-breakpoint
CREATE INDEX `pages_ws_edited_idx` ON `pages` (`workspace_id`,`last_edited_at`);--> statement-breakpoint
ALTER TABLE `activity` ADD `workspace_id` text;--> statement-breakpoint
CREATE INDEX `activity_ws_created_idx` ON `activity` (`workspace_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `files` ADD `workspace_id` text;--> statement-breakpoint
ALTER TABLE `files` ADD `kind` text DEFAULT 'upload' NOT NULL;--> statement-breakpoint
CREATE INDEX `files_ws_sha_idx` ON `files` (`workspace_id`,`sha256`,`status`);--> statement-breakpoint
CREATE INDEX `files_ws_usage_idx` ON `files` (`workspace_id`,`kind`,`status`,`size`);--> statement-breakpoint
ALTER TABLE `notifications` ADD `workspace_id` text;--> statement-breakpoint
CREATE INDEX `notifications_user_ws_idx` ON `notifications` (`user_id`,`workspace_id`,`read_at`,`created_at`);--> statement-breakpoint
ALTER TABLE `import_jobs` ADD `workspace_id` text;--> statement-breakpoint
CREATE INDEX `import_jobs_ws_user_idx` ON `import_jobs` (`workspace_id`,`user_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `job_failures` ADD `workspace_id` text;--> statement-breakpoint
CREATE INDEX `job_failures_ws_idx` ON `job_failures` (`workspace_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `search_rowmap` ADD `workspace_id` text;--> statement-breakpoint
CREATE INDEX `search_rowmap_ws_idx` ON `search_rowmap` (`workspace_id`);--> statement-breakpoint
UPDATE `workspace` SET `is_default` = 1 WHERE `id` = (SELECT `id` FROM `workspace` ORDER BY `created_at`, `id` LIMIT 1);
--> statement-breakpoint
UPDATE `teamspaces` SET `workspace_id` = (SELECT `id` FROM `workspace` WHERE `is_default` = 1) WHERE `workspace_id` IS NULL;
--> statement-breakpoint
UPDATE `pages` SET `workspace_id` = (SELECT `id` FROM `workspace` WHERE `is_default` = 1) WHERE `workspace_id` IS NULL;
--> statement-breakpoint
UPDATE `files` SET `workspace_id` = (SELECT `id` FROM `workspace` WHERE `is_default` = 1) WHERE `workspace_id` IS NULL;
--> statement-breakpoint
UPDATE `files` SET `kind` = 'export' WHERE `r2_key` LIKE 'exports/%';
--> statement-breakpoint
UPDATE `activity` SET `workspace_id` = (SELECT `id` FROM `workspace` WHERE `is_default` = 1) WHERE `workspace_id` IS NULL;
--> statement-breakpoint
UPDATE `notifications` SET `workspace_id` = (SELECT `id` FROM `workspace` WHERE `is_default` = 1) WHERE `workspace_id` IS NULL;
--> statement-breakpoint
UPDATE `api_tokens` SET `workspace_id` = (SELECT `id` FROM `workspace` WHERE `is_default` = 1) WHERE `workspace_id` IS NULL;
--> statement-breakpoint
UPDATE `import_jobs` SET `workspace_id` = (SELECT `id` FROM `workspace` WHERE `is_default` = 1) WHERE `workspace_id` IS NULL;
--> statement-breakpoint
UPDATE `job_failures` SET `workspace_id` = (SELECT `id` FROM `workspace` WHERE `is_default` = 1) WHERE `workspace_id` IS NULL;
--> statement-breakpoint
UPDATE `published_pages` SET `workspace_id` = (SELECT `id` FROM `workspace` WHERE `is_default` = 1), `legacy_slug` = `slug` WHERE `workspace_id` IS NULL;
--> statement-breakpoint
UPDATE `search_rowmap` SET `workspace_id` = (SELECT `p`.`workspace_id` FROM `pages` `p` WHERE `p`.`id` = `search_rowmap`.`page_id`) WHERE `workspace_id` IS NULL;
--> statement-breakpoint
INSERT INTO `workspace_members` (`workspace_id`, `user_id`, `role`, `role_source`, `status`, `status_reason`, `source`, `discord_roles_json`, `joined_at`, `last_active_at`, `created_at`, `updated_at`)
SELECT `w`.`id`, `u`.`id`,
  CASE `u`.`role` WHEN 'owner' THEN 'owner' WHEN 'admin' THEN 'admin' WHEN 'guest' THEN 'guest' ELSE 'member' END,
  'legacy',
  CASE WHEN `u`.`disabled` = 1 THEN 'suspended' ELSE 'active' END,
  CASE WHEN `u`.`disabled` = 1 THEN 'legacy_disabled' ELSE NULL END,
  'discord', COALESCE(`u`.`discord_roles_json`, '[]'), `u`.`created_at`, `u`.`last_seen_at`,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM `users` `u` JOIN `workspace` `w` ON `w`.`is_default` = 1
WHERE 1 ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO `workspace_role_mappings` (`workspace_id`, `discord_role_id`, `workspace_role`, `label`, `created_at`, `updated_at`)
SELECT `w`.`id`, `m`.`discord_role_id`,
  CASE `m`.`workspace_role` WHEN 'owner' THEN 'admin' WHEN 'admin' THEN 'admin' WHEN 'guest' THEN 'guest' ELSE 'member' END,
  `m`.`label`, `m`.`created_at`, `m`.`updated_at`
FROM `discord_role_mappings` `m` JOIN `workspace` `w` ON `w`.`is_default` = 1
WHERE 1 ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO `workspace_quotas` (`workspace_id`, `storage_bytes`, `per_file_bytes`, `max_pages`, `max_members`, `max_guests`, `guest_invites_per_day`, `exports_per_day`, `api_tokens_per_user`, `created_at`, `updated_at`)
SELECT `id`,
  COALESCE(json_extract(`settings_json`, '$.storageQuotaBytes'), 214748364800),
  COALESCE(json_extract(`settings_json`, '$.perFileLimitBytes'), 5368709120),
  MAX(250000, 2 * (SELECT COUNT(*) FROM `pages`)),
  1000, 200, 100, 10, 10,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM `workspace` WHERE 1 ON CONFLICT DO NOTHING;
--> statement-breakpoint
CREATE VIRTUAL TABLE `search_fts` USING fts5(ws, title, plain_text, properties_text, tokenize='unicode61 remove_diacritics 2');
--> statement-breakpoint
INSERT INTO `search_fts` (`rowid`, `ws`, `title`, `plain_text`, `properties_text`)
SELECT `sp`.`rowid`, 'w' || lower(`m`.`workspace_id`), `sp`.`title`, `sp`.`plain_text`, `sp`.`properties_text`
FROM `search_pages` `sp` JOIN `search_rowmap` `m` ON `m`.`rowid` = `sp`.`rowid`
WHERE `m`.`workspace_id` IS NOT NULL;
--> statement-breakpoint
CREATE TRIGGER `admin_audit_log_no_update` BEFORE UPDATE ON `admin_audit_log`
BEGIN
  SELECT RAISE(ABORT, 'admin_audit_log is append-only');
END;
--> statement-breakpoint
CREATE TRIGGER `admin_audit_log_no_delete` BEFORE DELETE ON `admin_audit_log`
BEGIN
  SELECT RAISE(ABORT, 'admin_audit_log is append-only');
END;
--> statement-breakpoint
CREATE TRIGGER `teamspaces_legacy_autofill` AFTER INSERT ON `teamspaces`
WHEN NEW.`workspace_id` IS NULL AND (SELECT COUNT(*) FROM `workspace`) = 1
BEGIN
  UPDATE `teamspaces` SET `workspace_id` = (SELECT `id` FROM `workspace`) WHERE rowid = NEW.rowid;
END;
--> statement-breakpoint
CREATE TRIGGER `pages_legacy_autofill` AFTER INSERT ON `pages`
WHEN NEW.`workspace_id` IS NULL AND (SELECT COUNT(*) FROM `workspace`) = 1
BEGIN
  UPDATE `pages` SET `workspace_id` = (SELECT `id` FROM `workspace`) WHERE rowid = NEW.rowid;
END;
--> statement-breakpoint
CREATE TRIGGER `files_legacy_autofill` AFTER INSERT ON `files`
WHEN NEW.`workspace_id` IS NULL AND (SELECT COUNT(*) FROM `workspace`) = 1
BEGIN
  UPDATE `files` SET `workspace_id` = (SELECT `id` FROM `workspace`),
    `kind` = CASE WHEN NEW.`r2_key` LIKE 'exports/%' THEN 'export' ELSE NEW.`kind` END
  WHERE rowid = NEW.rowid;
END;
--> statement-breakpoint
CREATE TRIGGER `activity_legacy_autofill` AFTER INSERT ON `activity`
WHEN NEW.`workspace_id` IS NULL AND (SELECT COUNT(*) FROM `workspace`) = 1
BEGIN
  UPDATE `activity` SET `workspace_id` = (SELECT `id` FROM `workspace`) WHERE rowid = NEW.rowid;
END;
--> statement-breakpoint
CREATE TRIGGER `notifications_legacy_autofill` AFTER INSERT ON `notifications`
WHEN NEW.`workspace_id` IS NULL AND (SELECT COUNT(*) FROM `workspace`) = 1
BEGIN
  UPDATE `notifications` SET `workspace_id` = (SELECT `id` FROM `workspace`) WHERE rowid = NEW.rowid;
END;
--> statement-breakpoint
CREATE TRIGGER `api_tokens_legacy_autofill` AFTER INSERT ON `api_tokens`
WHEN NEW.`workspace_id` IS NULL AND (SELECT COUNT(*) FROM `workspace`) = 1
BEGIN
  UPDATE `api_tokens` SET `workspace_id` = (SELECT `id` FROM `workspace`) WHERE rowid = NEW.rowid;
END;
--> statement-breakpoint
CREATE TRIGGER `import_jobs_legacy_autofill` AFTER INSERT ON `import_jobs`
WHEN NEW.`workspace_id` IS NULL AND (SELECT COUNT(*) FROM `workspace`) = 1
BEGIN
  UPDATE `import_jobs` SET `workspace_id` = (SELECT `id` FROM `workspace`) WHERE rowid = NEW.rowid;
END;
--> statement-breakpoint
CREATE TRIGGER `job_failures_legacy_autofill` AFTER INSERT ON `job_failures`
WHEN NEW.`workspace_id` IS NULL AND (SELECT COUNT(*) FROM `workspace`) = 1
BEGIN
  UPDATE `job_failures` SET `workspace_id` = (SELECT `id` FROM `workspace`) WHERE rowid = NEW.rowid;
END;
--> statement-breakpoint
CREATE TRIGGER `published_pages_legacy_autofill` AFTER INSERT ON `published_pages`
WHEN NEW.`workspace_id` IS NULL
BEGIN
  UPDATE `published_pages` SET
    `workspace_id` = (SELECT `p`.`workspace_id` FROM `pages` `p` WHERE `p`.`id` = NEW.`page_id`),
    `legacy_slug` = CASE WHEN (SELECT COUNT(*) FROM `workspace`) = 1
      AND NOT EXISTS (SELECT 1 FROM `published_pages` `o` WHERE `o`.`legacy_slug` = NEW.`slug`) THEN NEW.`slug` END
  WHERE rowid = NEW.rowid;
END;
--> statement-breakpoint
CREATE TRIGGER `search_rowmap_legacy_autofill` AFTER INSERT ON `search_rowmap`
WHEN NEW.`workspace_id` IS NULL
BEGIN
  UPDATE `search_rowmap` SET `workspace_id` = (SELECT `p`.`workspace_id` FROM `pages` `p` WHERE `p`.`id` = NEW.`page_id`) WHERE rowid = NEW.rowid;
END;
