ALTER TABLE `pages` ADD `verified_by` text;--> statement-breakpoint
ALTER TABLE `pages` ADD `verified_at` text;--> statement-breakpoint
ALTER TABLE `pages` ADD `verification_expires_at` text;--> statement-breakpoint
ALTER TABLE `pages` ADD `page_settings_json` text;--> statement-breakpoint
CREATE INDEX `pages_verification_expiry_idx` ON `pages` (`verification_expires_at`) WHERE verification_expires_at IS NOT NULL;