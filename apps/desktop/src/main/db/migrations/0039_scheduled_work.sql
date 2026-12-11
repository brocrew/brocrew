CREATE TABLE `scheduled_work` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`sender` text NOT NULL,
	`recipient` text,
	`parent` text,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`next_due_at` integer,
	`daily_at` text,
	`last_due_at` integer,
	`delivered_at` integer,
	`delivery_link` text,
	`wake_message_id` text,
	`reminder_occurrences` text DEFAULT '[]' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `scheduled_work_due_idx` ON `scheduled_work` (`next_due_at`) WHERE `scheduled_work`.`next_due_at` IS NOT NULL;
