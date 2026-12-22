--- Sumo: Qwen Code is no longer offered; its free sign-in ended 2026-04-15. A
--- saved one would stay eligible as the default and answer nothing. Jobs that
--- used it are unassigned first, as in 0013.
UPDATE `scheduled_jobs`
SET `provider_id` = NULL
WHERE `provider_id` IN (SELECT `id` FROM `providers` WHERE `type` = 'qwen-code');--> statement-breakpoint
DELETE FROM `providers` WHERE `type` = 'qwen-code';--> statement-breakpoint
DELETE FROM `oauth_tokens` WHERE `provider` = 'qwen-code';
