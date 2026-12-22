ALTER TABLE `conversations` ADD `first_user_message` text;--> statement-breakpoint
ALTER TABLE `conversations` ADD `synopsis` text;--> statement-breakpoint
ALTER TABLE `conversations` ADD `device_id` text;--> statement-breakpoint
CREATE INDEX `conversations_device_id_idx` ON `conversations` (`device_id`);