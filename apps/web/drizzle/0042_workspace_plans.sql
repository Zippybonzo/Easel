-- Workspace plans: each workspace is on a plan (free, pro, business, enterprise) that sets its
-- limits and which features it can use. No payment provider yet: admins ask to upgrade and an
-- operator moves them (plan_upgrade_requests). Existing workspaces keep the limits they have
-- today (workspace_quotas.custom = 1) but start on the free plan's features, except the default
-- workspace, which is the operator's own and goes on enterprise.
CREATE TABLE `plans` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`tagline` text DEFAULT '' NOT NULL,
	`price_cents` integer,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`is_public` integer DEFAULT 1 NOT NULL,
	`quotas_json` text NOT NULL,
	`features_json` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `plan_upgrade_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`requested_by` text NOT NULL,
	`from_plan_id` text NOT NULL,
	`to_plan_id` text NOT NULL,
	`trigger` text,
	`message` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`reviewed_by` text,
	`reviewed_at` text,
	`review_note` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `plan_upgrade_requests_status_idx` ON `plan_upgrade_requests` (`status`,`created_at`);
--> statement-breakpoint
CREATE INDEX `plan_upgrade_requests_ws_idx` ON `plan_upgrade_requests` (`workspace_id`,`created_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX `plan_upgrade_requests_pending_uq` ON `plan_upgrade_requests` (`workspace_id`) WHERE status = 'pending';
--> statement-breakpoint
ALTER TABLE `workspace` ADD `plan_id` text DEFAULT 'free' NOT NULL;
--> statement-breakpoint
ALTER TABLE `workspace_quotas` ADD `custom` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
INSERT INTO `plans` (`id`, `name`, `tagline`, `price_cents`, `sort_order`, `is_public`, `quotas_json`, `features_json`, `created_at`, `updated_at`) VALUES
('free', 'Free', 'For small teams getting started', 0, 0, 1,
 '{"storageBytes":2147483648,"perFileBytes":26214400,"maxPages":1000,"maxMembers":10,"maxGuests":5,"guestInvitesPerDay":10,"exportsPerDay":1,"apiTokensPerUser":0}',
 '[]', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('pro', 'Pro', 'For teams that live in Easel', 800, 1, 1,
 '{"storageBytes":107374182400,"perFileBytes":262144000,"maxPages":50000,"maxMembers":100,"maxGuests":50,"guestInvitesPerDay":50,"exportsPerDay":5,"apiTokensPerUser":10}',
 '["page_analytics","automations","api_access"]', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('business', 'Business', 'Control, scale and support', 1500, 2, 1,
 '{"storageBytes":1099511627776,"perFileBytes":1073741824,"maxPages":500000,"maxMembers":1000,"maxGuests":500,"guestInvitesPerDay":200,"exportsPerDay":20,"apiTokensPerUser":50}',
 '["page_analytics","automations","api_access","role_mappings","audit_log","priority_support"]', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('enterprise', 'Enterprise', 'Custom limits and a direct line to us', NULL, 3, 1,
 '{"storageBytes":10995116277760,"perFileBytes":5368709120,"maxPages":10000000,"maxMembers":100000,"maxGuests":10000,"guestInvitesPerDay":1000,"exportsPerDay":100,"apiTokensPerUser":200}',
 '["page_analytics","automations","api_access","role_mappings","audit_log","priority_support"]', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'));
--> statement-breakpoint
UPDATE `workspace_quotas` SET `custom` = 1;
--> statement-breakpoint
UPDATE `workspace` SET `plan_id` = 'enterprise' WHERE `is_default` = 1;
