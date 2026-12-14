-- Chess clocks (src/lib/chess/clock.ts). `deadline_at` is when the side to move runs out of time
-- (epoch ms); a flagged game is settled when somebody looks at it and by the ten-minute sweep.
ALTER TABLE `chess_games` ADD `clock_kind` text;
--> statement-breakpoint
ALTER TABLE `chess_games` ADD `clock_base_ms` integer;
--> statement-breakpoint
ALTER TABLE `chess_games` ADD `clock_inc_ms` integer;
--> statement-breakpoint
ALTER TABLE `chess_games` ADD `white_ms` integer;
--> statement-breakpoint
ALTER TABLE `chess_games` ADD `black_ms` integer;
--> statement-breakpoint
ALTER TABLE `chess_games` ADD `turn_started_at` integer;
--> statement-breakpoint
ALTER TABLE `chess_games` ADD `deadline_at` integer;
--> statement-breakpoint
CREATE INDEX `chess_games_deadline_idx` ON `chess_games` (`deadline_at`) WHERE `deadline_at` IS NOT NULL;
