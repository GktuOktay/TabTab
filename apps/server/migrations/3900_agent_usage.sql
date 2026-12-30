-- spec-0041 REQ-1, REQ-12, REQ-13: ajanın UTC günü başına sayaçları ve günlük sınırları (NULL = sınırsız).
CREATE TABLE `agent_usage_day` (
	`agent_id` text NOT NULL REFERENCES `agent`(`id`),
	`day` text NOT NULL CHECK (`day` LIKE '____-__-__'),
	`requests` integer NOT NULL DEFAULT 0 CHECK (`requests` >= 0),
	`writes` integer NOT NULL DEFAULT 0 CHECK (`writes` >= 0),
	PRIMARY KEY (`agent_id`, `day`)
);
--> statement-breakpoint
ALTER TABLE `agent` ADD `daily_request_limit` integer CHECK (`daily_request_limit` BETWEEN 1 AND 1000000);
--> statement-breakpoint
ALTER TABLE `agent` ADD `daily_write_limit` integer CHECK (`daily_write_limit` BETWEEN 1 AND 1000000);
