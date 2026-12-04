-- Web Push subscriptions: one per browser that turned on Easel notifications. A chat message
-- that pings someone without Easel open is pushed to each of theirs (src/server/push). The
-- endpoint is the push service's URL for that browser; p256dh and auth encrypt the payload.
CREATE TABLE `push_subscriptions` (
	`endpoint` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `push_subscriptions_user_idx` ON `push_subscriptions` (`user_id`);
