-- Compose (docs/mail.md): files attached to a draft, kept with it until it is sent.
ALTER TABLE `mail_drafts` ADD `attachments_json` text;
