-- Agents working on a reply in Easel Chat, so a room opened (or refreshed) mid-answer still shows
-- them thinking. Written when a message wakes an agent, deleted when it answers or gives up;
-- rows older than a few minutes are ignored (a run that died without cleaning up).
CREATE TABLE `chat_agent_runs` (
	`room_id` text NOT NULL,
	`agent_id` text NOT NULL,
	`reply_to` text NOT NULL,
	`started_at` text NOT NULL,
	`activity` text,
	PRIMARY KEY(`room_id`, `agent_id`, `reply_to`)
);
