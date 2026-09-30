DROP TRIGGER IF EXISTS `teamspaces_legacy_autofill`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `pages_legacy_autofill`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `files_legacy_autofill`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `activity_legacy_autofill`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `notifications_legacy_autofill`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `api_tokens_legacy_autofill`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `import_jobs_legacy_autofill`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `job_failures_legacy_autofill`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `published_pages_legacy_autofill`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `search_rowmap_legacy_autofill`;
--> statement-breakpoint
CREATE TRIGGER `teamspaces_workspace_required` BEFORE INSERT ON `teamspaces`
WHEN NEW.`workspace_id` IS NULL
BEGIN
  SELECT RAISE(ABORT, 'tenancy: teamspaces.workspace_id is required');
END;
--> statement-breakpoint
CREATE TRIGGER `teamspaces_workspace_immutable` BEFORE UPDATE OF `workspace_id` ON `teamspaces`
WHEN OLD.`workspace_id` IS NOT NULL AND NEW.`workspace_id` IS NOT OLD.`workspace_id`
BEGIN
  SELECT RAISE(ABORT, 'tenancy: teamspaces.workspace_id cannot change');
END;
--> statement-breakpoint
CREATE TRIGGER `pages_workspace_required` BEFORE INSERT ON `pages`
WHEN NEW.`workspace_id` IS NULL
BEGIN
  SELECT RAISE(ABORT, 'tenancy: pages.workspace_id is required');
END;
--> statement-breakpoint
CREATE TRIGGER `pages_workspace_immutable` BEFORE UPDATE OF `workspace_id` ON `pages`
WHEN OLD.`workspace_id` IS NOT NULL AND NEW.`workspace_id` IS NOT OLD.`workspace_id`
BEGIN
  SELECT RAISE(ABORT, 'tenancy: pages.workspace_id cannot change');
END;
--> statement-breakpoint
CREATE TRIGGER `files_workspace_required` BEFORE INSERT ON `files`
WHEN NEW.`workspace_id` IS NULL
BEGIN
  SELECT RAISE(ABORT, 'tenancy: files.workspace_id is required');
END;
--> statement-breakpoint
CREATE TRIGGER `files_workspace_immutable` BEFORE UPDATE OF `workspace_id` ON `files`
WHEN OLD.`workspace_id` IS NOT NULL AND NEW.`workspace_id` IS NOT OLD.`workspace_id`
BEGIN
  SELECT RAISE(ABORT, 'tenancy: files.workspace_id cannot change');
END;
--> statement-breakpoint
CREATE TRIGGER `api_tokens_workspace_required` BEFORE INSERT ON `api_tokens`
WHEN NEW.`workspace_id` IS NULL
BEGIN
  SELECT RAISE(ABORT, 'tenancy: api_tokens.workspace_id is required');
END;
--> statement-breakpoint
CREATE TRIGGER `api_tokens_workspace_immutable` BEFORE UPDATE OF `workspace_id` ON `api_tokens`
WHEN OLD.`workspace_id` IS NOT NULL AND NEW.`workspace_id` IS NOT OLD.`workspace_id`
BEGIN
  SELECT RAISE(ABORT, 'tenancy: api_tokens.workspace_id cannot change');
END;
--> statement-breakpoint
CREATE TRIGGER `import_jobs_workspace_required` BEFORE INSERT ON `import_jobs`
WHEN NEW.`workspace_id` IS NULL
BEGIN
  SELECT RAISE(ABORT, 'tenancy: import_jobs.workspace_id is required');
END;
--> statement-breakpoint
CREATE TRIGGER `import_jobs_workspace_immutable` BEFORE UPDATE OF `workspace_id` ON `import_jobs`
WHEN OLD.`workspace_id` IS NOT NULL AND NEW.`workspace_id` IS NOT OLD.`workspace_id`
BEGIN
  SELECT RAISE(ABORT, 'tenancy: import_jobs.workspace_id cannot change');
END;
--> statement-breakpoint
CREATE TRIGGER `notifications_workspace_required` BEFORE INSERT ON `notifications`
WHEN NEW.`workspace_id` IS NULL
BEGIN
  SELECT RAISE(ABORT, 'tenancy: notifications.workspace_id is required');
END;
--> statement-breakpoint
CREATE TRIGGER `notifications_workspace_immutable` BEFORE UPDATE OF `workspace_id` ON `notifications`
WHEN OLD.`workspace_id` IS NOT NULL AND NEW.`workspace_id` IS NOT OLD.`workspace_id`
BEGIN
  SELECT RAISE(ABORT, 'tenancy: notifications.workspace_id cannot change');
END;
--> statement-breakpoint
CREATE TRIGGER `published_pages_workspace_required` BEFORE INSERT ON `published_pages`
WHEN NEW.`workspace_id` IS NULL
BEGIN
  SELECT RAISE(ABORT, 'tenancy: published_pages.workspace_id is required');
END;
--> statement-breakpoint
CREATE TRIGGER `published_pages_workspace_immutable` BEFORE UPDATE OF `workspace_id` ON `published_pages`
WHEN OLD.`workspace_id` IS NOT NULL AND NEW.`workspace_id` IS NOT OLD.`workspace_id`
BEGIN
  SELECT RAISE(ABORT, 'tenancy: published_pages.workspace_id cannot change');
END;
--> statement-breakpoint
CREATE TRIGGER `search_rowmap_workspace_required` BEFORE INSERT ON `search_rowmap`
WHEN NEW.`workspace_id` IS NULL
BEGIN
  SELECT RAISE(ABORT, 'tenancy: search_rowmap.workspace_id is required');
END;
--> statement-breakpoint
CREATE TRIGGER `search_rowmap_workspace_immutable` BEFORE UPDATE OF `workspace_id` ON `search_rowmap`
WHEN OLD.`workspace_id` IS NOT NULL AND NEW.`workspace_id` IS NOT OLD.`workspace_id`
BEGIN
  SELECT RAISE(ABORT, 'tenancy: search_rowmap.workspace_id cannot change');
END;
--> statement-breakpoint
CREATE TRIGGER `pages_parent_same_workspace_insert` BEFORE INSERT ON `pages`
WHEN (NEW.`parent_type` IN ('page','database') AND NOT EXISTS (
    SELECT 1 FROM `pages` `p` WHERE `p`.`id` = NEW.`parent_id` AND `p`.`workspace_id` = NEW.`workspace_id`))
  OR (NEW.`parent_type` = 'teamspace' AND NOT EXISTS (
    SELECT 1 FROM `teamspaces` `t` WHERE `t`.`id` = NEW.`parent_id` AND `t`.`workspace_id` = NEW.`workspace_id`))
BEGIN
  SELECT RAISE(ABORT, 'tenancy: a page must stay in its parent''s workspace');
END;
--> statement-breakpoint
CREATE TRIGGER `pages_parent_same_workspace_update` BEFORE UPDATE OF `parent_type`, `parent_id`, `workspace_id` ON `pages`
WHEN (NEW.`parent_type` IN ('page','database') AND NOT EXISTS (
    SELECT 1 FROM `pages` `p` WHERE `p`.`id` = NEW.`parent_id` AND `p`.`workspace_id` = NEW.`workspace_id`))
  OR (NEW.`parent_type` = 'teamspace' AND NOT EXISTS (
    SELECT 1 FROM `teamspaces` `t` WHERE `t`.`id` = NEW.`parent_id` AND `t`.`workspace_id` = NEW.`workspace_id`))
BEGIN
  SELECT RAISE(ABORT, 'tenancy: a page must stay in its parent''s workspace');
END;
--> statement-breakpoint
CREATE TRIGGER `page_shares_teamspace_same_workspace` BEFORE INSERT ON `page_shares`
WHEN NEW.`subject_type` = 'teamspace' AND NOT EXISTS (
  SELECT 1 FROM `teamspaces` `t` JOIN `pages` `p` ON `p`.`id` = NEW.`page_id`
  WHERE `t`.`id` = NEW.`subject_id` AND `t`.`workspace_id` = `p`.`workspace_id`)
BEGIN
  SELECT RAISE(ABORT, 'tenancy: teamspace share outside the page''s workspace');
END;
