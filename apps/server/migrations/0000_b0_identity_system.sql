-- B0 kimlik ve sistem tabloları (spec-0001 §6.1, §20.9). Elle gözden geçirilen SQL; tetikleyiciler triggers.sql'de.
-- Zaman ISO 8601 UTC. `audit_event` bu dosyada bir kez yaratılır; sonrası yalnız ADD COLUMN (§14.1).
CREATE TABLE `ceo_user` (
	`id` text PRIMARY KEY NOT NULL CHECK (`id` = 'ceo'),
	`display_name` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `webauthn_credential` (
	`id` text PRIMARY KEY NOT NULL,
	`public_key` blob NOT NULL,
	`sign_count` integer NOT NULL DEFAULT 0,
	`transports` text,
	`aaguid` text,
	`label` text,
	`created_at` text NOT NULL,
	`last_used_at` text,
	`revoked_at` text
);
--> statement-breakpoint
CREATE TABLE `enroll_code` (
	`code_hash` text PRIMARY KEY NOT NULL,
	`purpose` text NOT NULL DEFAULT 'enroll' CHECK (`purpose` IN ('enroll','recovery')),
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`used_at` text
);
--> statement-breakpoint
CREATE TABLE `session` (
	`id_hash` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`last_seen_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`user_agent` text,
	`ip` text,
	`csrf_token_hash` text NOT NULL,
	`revoked_at` text
);
--> statement-breakpoint
CREATE INDEX `session_expires_at_idx` ON `session` (`expires_at`);
--> statement-breakpoint
CREATE TABLE `webauthn_challenge` (
	`nonce` text PRIMARY KEY NOT NULL,
	`purpose` text NOT NULL CHECK (`purpose` IN ('login','register','sign','approve')),
	`subject_type` text,
	`subject_id` text,
	`version_n` integer,
	`body_hash` text,
	`challenge` text NOT NULL,
	`session_id` text,
	`bind_json` text,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`used_at` text
);
--> statement-breakpoint
CREATE INDEX `webauthn_challenge_expires_at_idx` ON `webauthn_challenge` (`expires_at`);
--> statement-breakpoint
CREATE TABLE `agent` (
	`id` text PRIMARY KEY NOT NULL,
	`display_name` text NOT NULL,
	`created_at` text NOT NULL,
	`paused_at` text
);
--> statement-breakpoint
CREATE TABLE `agent_token` (
	`id` text PRIMARY KEY NOT NULL,
	`agent_id` text NOT NULL REFERENCES `agent`(`id`),
	`token_hash` text NOT NULL,
	`prefix` text NOT NULL,
	`scopes` text NOT NULL,
	`projects` text NOT NULL,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`last_used_at` text,
	`revoked_at` text,
	`revoked_reason` text,
	`paused_at` text,
	`paused_reason` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_token_token_hash_uq` ON `agent_token` (`token_hash`);
--> statement-breakpoint
CREATE INDEX `agent_token_agent_id_idx` ON `agent_token` (`agent_id`);
--> statement-breakpoint
CREATE TABLE `idempotency_key` (
	`principal_key` text NOT NULL,
	`key` text NOT NULL,
	`request_hash` text NOT NULL,
	`status_code` integer,
	`response_json` text,
	`created_at` text NOT NULL,
	PRIMARY KEY (`principal_key`, `key`)
);
--> statement-breakpoint
CREATE INDEX `idempotency_key_created_at_idx` ON `idempotency_key` (`created_at`);
--> statement-breakpoint
CREATE TABLE `audit_event` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`at` text NOT NULL,
	`actor_kind` text NOT NULL CHECK (`actor_kind` IN ('ceo','agent','system')),
	`actor_id` text NOT NULL,
	`token_id` text,
	`via` text NOT NULL CHECK (`via` IN ('rest','mcp','job','cli')),
	`action` text NOT NULL,
	`record_type` text NOT NULL,
	`record_id` text NOT NULL,
	`result` text NOT NULL CHECK (`result` IN ('ok','denied')),
	`reason` text,
	`before` text,
	`after` text,
	`summary` text NOT NULL,
	`payload_json` text,
	`request_id` text,
	`prev_hash` text NOT NULL,
	`hash` text NOT NULL,
	`hash_v` integer NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE UNIQUE INDEX `audit_event_hash_uq` ON `audit_event` (`hash`);
--> statement-breakpoint
CREATE UNIQUE INDEX `audit_event_id_uq` ON `audit_event` (`id`);
--> statement-breakpoint
CREATE INDEX `audit_event_record_idx` ON `audit_event` (`record_type`, `record_id`);
--> statement-breakpoint
CREATE INDEX `audit_event_actor_idx` ON `audit_event` (`actor_id`, `at`);
--> statement-breakpoint
CREATE TABLE `audit_anchor` (
	`event_id` text PRIMARY KEY NOT NULL,
	`seq` integer NOT NULL,
	`hash` text NOT NULL,
	`at` text NOT NULL,
	`kind` text NOT NULL CHECK (`kind` IN ('daily','sign')),
	`spooled_at` text
);
--> statement-breakpoint
CREATE INDEX `audit_anchor_pending_idx` ON `audit_anchor` (`spooled_at`, `seq`);
--> statement-breakpoint
CREATE TABLE `project_counter` (
	`project_id` text NOT NULL,
	`kind` text NOT NULL,
	`next` integer NOT NULL DEFAULT 1,
	PRIMARY KEY (`project_id`, `kind`)
);
--> statement-breakpoint
CREATE TABLE `job_run` (
	`id` text PRIMARY KEY NOT NULL,
	`job` text NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`result` text CHECK (`result` IS NULL OR `result` IN ('ok','failed')),
	`detail` text
);
--> statement-breakpoint
CREATE INDEX `job_run_job_idx` ON `job_run` (`job`, `started_at`);
