-- A rule for every conversation may opt in to DMs and group chats (text replies only).
ALTER TABLE `chat_automations` ADD `include_dms` integer DEFAULT 0 NOT NULL;
