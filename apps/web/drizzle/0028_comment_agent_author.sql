-- A comment an agent wrote on someone's behalf (a reply to an @mention, or `add_comment`). Null
-- for everything people type. `"easel"` is Easel Agent; anything else is a custom agent's id.
-- `author_id` still names the person it was written for: they are accountable for it and can
-- delete it. No index: it is only read along with the rest of a page's comments.
ALTER TABLE `comments` ADD `agent_id` text;
