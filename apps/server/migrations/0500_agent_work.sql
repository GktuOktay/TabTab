-- WP-4 (F-103): ajan iş alımı ve kilit. Yalnız YENİ tablolar (genişlet-daralt). Aralık 0500-0599 bu işe ayrılmıştır.
-- Etkin kilit = `released_at IS NULL`. Kısmi UNIQUE dizin "bir işi aynı anda iki ajan alamaz" kuralının son güvencesidir
-- (servis de BEGIN IMMEDIATE içinde önce kontrol eder; yarışta kaybeden UNIQUE ihlali alır ve 409 görür).
CREATE TABLE `issue_claim` (
	`id` text PRIMARY KEY NOT NULL,
	`issue_id` text NOT NULL REFERENCES `issue`(`id`),
	`agent_id` text NOT NULL REFERENCES `agent`(`id`),
	`claimed_at` text NOT NULL,
	`heartbeat_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`ttl_seconds` integer NOT NULL CHECK (`ttl_seconds` BETWEEN 60 AND 3600),
	`released_at` text,
	`release_reason` text CHECK (`release_reason` IS NULL OR `release_reason` IN ('released','expired','forced')),
	`release_note` text,
	CHECK ((`released_at` IS NULL) = (`release_reason` IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `issue_claim_active_issue_uq` ON `issue_claim` (`issue_id`) WHERE `released_at` IS NULL;
--> statement-breakpoint
CREATE INDEX `issue_claim_active_agent_idx` ON `issue_claim` (`agent_id`) WHERE `released_at` IS NULL;
--> statement-breakpoint
CREATE INDEX `issue_claim_active_expiry_idx` ON `issue_claim` (`expires_at`) WHERE `released_at` IS NULL;
--> statement-breakpoint
CREATE TABLE `agent_work_setting` (
	`key` text PRIMARY KEY NOT NULL CHECK (`key` IN ('max_active_claims','default_ttl_seconds')),
	`value` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `agent_work_setting` (`key`, `value`) VALUES ('max_active_claims', 1), ('default_ttl_seconds', 900);
