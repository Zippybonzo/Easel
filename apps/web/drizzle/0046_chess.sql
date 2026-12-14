-- Chess in Easel Chat (docs/chat.md). A game is one row: the challenge, the moves and the result.
-- Every change is a single guarded UPDATE (`WHERE id = ? AND rev = ?`), so two people acting at
-- once can't both win. Ratings are per workspace and only move in the same batch that finishes a
-- rated game (`rating_token` ties the two together, so a game is never counted twice).
CREATE TABLE `chess_games` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`room_id` text NOT NULL,
	`message_id` text,
	`challenger_id` text NOT NULL,
	`opponent_id` text,
	`challenger_color` text NOT NULL,
	`rated` integer NOT NULL DEFAULT 1,
	`status` text NOT NULL DEFAULT 'pending',
	`white_id` text,
	`black_id` text,
	`fen` text NOT NULL,
	`moves` text NOT NULL DEFAULT '',
	`ply` integer NOT NULL DEFAULT 0,
	`rev` integer NOT NULL DEFAULT 0,
	`draw_offer_by` text,
	`result` text,
	`reason` text,
	`white_rating` integer,
	`black_rating` integer,
	`white_delta` integer,
	`black_delta` integer,
	`rating_token` text,
	`created_at` text NOT NULL,
	`started_at` text,
	`last_move_at` text,
	`finished_at` text
);
--> statement-breakpoint
CREATE INDEX `chess_games_room_idx` ON `chess_games` (`room_id`, `created_at`);
--> statement-breakpoint
CREATE INDEX `chess_games_challenger_idx` ON `chess_games` (`workspace_id`, `challenger_id`, `status`);
--> statement-breakpoint
CREATE INDEX `chess_games_white_idx` ON `chess_games` (`workspace_id`, `white_id`, `status`);
--> statement-breakpoint
CREATE INDEX `chess_games_black_idx` ON `chess_games` (`workspace_id`, `black_id`, `status`);
--> statement-breakpoint
CREATE TABLE `chess_ratings` (
	`workspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`rating` integer NOT NULL DEFAULT 1200,
	`peak` integer NOT NULL DEFAULT 1200,
	`games` integer NOT NULL DEFAULT 0,
	`wins` integer NOT NULL DEFAULT 0,
	`losses` integer NOT NULL DEFAULT 0,
	`draws` integer NOT NULL DEFAULT 0,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`workspace_id`, `user_id`)
);
--> statement-breakpoint
CREATE INDEX `chess_ratings_rank_idx` ON `chess_ratings` (`workspace_id`, `rating`);
