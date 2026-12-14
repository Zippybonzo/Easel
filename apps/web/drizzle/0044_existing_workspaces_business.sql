-- Moves every existing workspace (except the default one, which is already on enterprise) onto
-- the Business plan. Their limits follow the plan too, unless they hold a hand-set limit above
-- Business's, in which case the workspace keeps its limits rather than shrink.
UPDATE `workspace_quotas` SET `custom` = 0
WHERE `workspace_id` IN (SELECT `id` FROM `workspace` WHERE `plan_id` = 'free' AND `is_default` = 0)
  AND `storage_bytes` <= 1099511627776
  AND `per_file_bytes` <= 1073741824
  AND `max_pages` <= 500000
  AND `max_members` <= 1000
  AND `max_guests` <= 500
  AND `guest_invites_per_day` <= 200
  AND `exports_per_day` <= 20
  AND `api_tokens_per_user` <= 50;
--> statement-breakpoint
UPDATE `workspace` SET `plan_id` = 'business' WHERE `plan_id` = 'free' AND `is_default` = 0;
