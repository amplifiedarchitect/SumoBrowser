CREATE TABLE `oauth_tokens` (
	`sumo_id` text NOT NULL,
	`provider` text NOT NULL,
	`access_token` text NOT NULL,
	`refresh_token` text NOT NULL,
	`expires_at` integer NOT NULL,
	`email` text,
	`account_id` text,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`sumo_id`, `provider`)
);
--> statement-breakpoint
CREATE INDEX `oauth_tokens_sumo_id_idx` ON `oauth_tokens` (`sumo_id`);