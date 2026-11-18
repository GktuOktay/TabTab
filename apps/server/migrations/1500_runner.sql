-- spec-0007: TabTab Runner. Yalnız YENİ tablolar (genişlet-daralt). Aralık 1500-1599 bu işe ayrılmıştır.
-- `runner_setting`: anahtar/değer (kill switch `enabled` varsayılan KAPALI: satır yok = kapalı).
-- `runner_session`: iş kaydı → Claude oturum kimliği, son kullanım, bağlam büyüklüğü tahmini ve ajanın yazdığı özet (≤ 800 token).
-- `runner_run`: runner'ın her çalışması için token ölçümü. `runner_baseline`: CEO'nun elle oturum token kaydı (bir haftalık temel ölçüm).
CREATE TABLE `runner_setting` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `runner_session` (
	`agent_id` text NOT NULL REFERENCES `agent`(`id`),
	`item_kind` text NOT NULL CHECK (`item_kind` IN ('issue','question','spec','diagram','approval','chat')),
	`item_id` text NOT NULL,
	`item_key` text NOT NULL,
	`session_id` text,
	`last_used_at` text,
	`transcript_tokens` integer NOT NULL DEFAULT 0 CHECK (`transcript_tokens` >= 0),
	`summary` text,
	`summary_at` text,
	`updated_at` text NOT NULL,
	PRIMARY KEY (`agent_id`, `item_kind`, `item_id`)
);
--> statement-breakpoint
CREATE TABLE `runner_run` (
	`id` text PRIMARY KEY NOT NULL,
	`agent_id` text NOT NULL REFERENCES `agent`(`id`),
	`item_kind` text NOT NULL CHECK (`item_kind` IN ('issue','question','spec','diagram','approval','chat')),
	`item_id` text NOT NULL,
	`item_key` text NOT NULL,
	`project_id` text REFERENCES `project`(`id`),
	`model` text NOT NULL,
	`mode` text NOT NULL CHECK (`mode` IN ('resumed','fresh','triage')),
	`input_tokens` integer NOT NULL CHECK (`input_tokens` >= 0),
	`output_tokens` integer NOT NULL CHECK (`output_tokens` >= 0),
	`cache_read_tokens` integer NOT NULL CHECK (`cache_read_tokens` >= 0),
	`cache_write_tokens` integer NOT NULL CHECK (`cache_write_tokens` >= 0),
	`duration_ms` integer NOT NULL CHECK (`duration_ms` >= 0),
	`outcome` text NOT NULL CHECK (`outcome` IN ('done','no_action','error','capped','timeout')),
	`session_id` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `runner_run_created_idx` ON `runner_run` (`created_at`);
--> statement-breakpoint
CREATE TABLE `runner_baseline` (
	`id` text PRIMARY KEY NOT NULL,
	`day` text NOT NULL,
	`label` text NOT NULL,
	`items` integer NOT NULL DEFAULT 1 CHECK (`items` >= 0),
	`input_tokens` integer NOT NULL DEFAULT 0,
	`output_tokens` integer NOT NULL DEFAULT 0,
	`cache_read_tokens` integer NOT NULL DEFAULT 0,
	`cache_write_tokens` integer NOT NULL DEFAULT 0,
	`source` text NOT NULL CHECK (`source` IN ('manual','import')),
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `runner_baseline_day_idx` ON `runner_baseline` (`day`);
