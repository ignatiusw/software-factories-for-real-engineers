CREATE TABLE `pending_notifications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`type` text NOT NULL,
	`recipient_id` integer NOT NULL,
	`data` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`comment_id` integer,
	`refund_id` integer,
	`created_at` text NOT NULL,
	`last_tried_at` text,
	`next_due_at` text NOT NULL,
	`failed_at` text,
	FOREIGN KEY (`recipient_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`comment_id`) REFERENCES `comments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`refund_id`) REFERENCES `refunds`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pending_notifications_idempotency_key_unique` ON `pending_notifications` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `pending_notifications_next_due_idx` ON `pending_notifications` (`next_due_at`);