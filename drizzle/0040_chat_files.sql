-- Images uploaded into chat. A row says "this file is shown in this message", so whoever can
-- read the room can read the file (`fileAccess` in src/server/files). Rows go when the message
-- is deleted or edited to drop the image; the uploader can always read their own file.
CREATE TABLE `chat_files` (
	`message_id` text NOT NULL,
	`file_id` text NOT NULL,
	`room_id` text NOT NULL,
	PRIMARY KEY(`message_id`, `file_id`)
);
--> statement-breakpoint
CREATE INDEX `chat_files_file_idx` ON `chat_files` (`file_id`);
