-- Outlook and IMAP accounts (docs/mail.md): which folder a message is in at the provider, and
-- whether it is flagged there. Outlook keeps both per message, not per conversation.
ALTER TABLE `mail_messages` ADD `folder` text;--> statement-breakpoint
ALTER TABLE `mail_messages` ADD `flagged` integer DEFAULT 0 NOT NULL;
