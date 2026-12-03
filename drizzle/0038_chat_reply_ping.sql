-- Whether a reply pinged the person (or woke the agent) it answers. On by default, as on
-- Discord; the replier can turn it off for one reply.
ALTER TABLE `chat_messages` ADD `reply_ping` integer DEFAULT 1 NOT NULL;
