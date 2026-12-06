-- Messages an agent sent to a person that they have not read yet, per conversation. Bumped by
-- `postAgentMessage`, cleared when the person opens the conversation. The partial index makes
-- the shell's unread count one small indexed read.
ALTER TABLE `ai_threads` ADD `unread` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE INDEX `ai_threads_unread_idx` ON `ai_threads` (`workspace_id`,`user_id`) WHERE unread > 0;
--> statement-breakpoint
CREATE INDEX `ai_threads_agent_user_idx` ON `ai_threads` (`agent_id`,`user_id`,`kind`) WHERE agent_id IS NOT NULL;
