CREATE TABLE `knock_prefix` (
	`prefix` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
ALTER TABLE `pending_notifications` ADD `recipient_email` text DEFAULT '' NOT NULL;--> statement-breakpoint
-- Edited by hand, with the default above. Existing databases are migrated, not
-- only reseeded, and their rows still waiting to be sent need an address.
UPDATE `pending_notifications` SET `recipient_email` = (SELECT `email` FROM `users` WHERE `users`.`id` = `pending_notifications`.`recipient_id`);
