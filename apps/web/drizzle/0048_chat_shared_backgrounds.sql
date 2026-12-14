-- A backdrop for a whole conversation, set by someone who manages it. A person's own choice
-- (chat_members.background_json) still wins; this is what everyone else sees.
ALTER TABLE `chat_rooms` ADD `background_json` text;
