-- Mail: how often the member has written to a contact, so the people they actually write to
-- come first when addressing an email (received mail alone doesn't make someone a contact).
ALTER TABLE `mail_contacts` ADD `sent` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
UPDATE `mail_contacts` SET `sent` = (
  SELECT COUNT(*) FROM `mail_messages` m JOIN `mail_accounts` a ON a.id = m.account_id
  WHERE a.user_id = `mail_contacts`.`user_id` AND m.outgoing = 1
    AND m.to_json LIKE '%"' || `mail_contacts`.`address` || '"%'
);
