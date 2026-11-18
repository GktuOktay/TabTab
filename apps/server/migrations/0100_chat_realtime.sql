-- spec-0002 (B2): sohbet kanalları/mesajları, okuma imleçleri, SSE olay günlüğü, zamanlanmış ajan işleri.
-- Numara aralığı 0100-0199 (paralel fazlar 0200+ kullanır). Tetikleyici yok (triggers.sql'e dokunulmaz).
CREATE TABLE `chat_channel` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`project_id` text REFERENCES `project`(`id`),
	`agent_id` text REFERENCES `agent`(`id`),
	`created_at` text NOT NULL,
	CHECK ((`kind` = 'project' AND `project_id` IS NOT NULL AND `agent_id` IS NULL) OR (`kind` = 'dm' AND `agent_id` IS NOT NULL AND `project_id` IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `chat_channel_project_uq` ON `chat_channel` (`project_id`) WHERE `kind` = 'project';
--> statement-breakpoint
CREATE UNIQUE INDEX `chat_channel_dm_uq` ON `chat_channel` (`agent_id`) WHERE `kind` = 'dm';
--> statement-breakpoint
CREATE TABLE `chat_message` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`channel_id` text NOT NULL REFERENCES `chat_channel`(`id`),
	`author` text NOT NULL,
	`body` text NOT NULL CHECK (length(trim(`body`)) > 0),
	`mentions` text NOT NULL DEFAULT '[]',
	`links` text NOT NULL DEFAULT '[]',
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `chat_message_id_uq` ON `chat_message` (`id`);
--> statement-breakpoint
CREATE INDEX `chat_message_channel_seq_idx` ON `chat_message` (`channel_id`, `seq`);
--> statement-breakpoint
CREATE TABLE `chat_read_cursor` (
	`reader` text NOT NULL,
	`channel_id` text NOT NULL REFERENCES `chat_channel`(`id`),
	`last_seq` integer NOT NULL DEFAULT 0,
	PRIMARY KEY (`reader`, `channel_id`)
);
--> statement-breakpoint
CREATE TABLE `event_log` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`project_id` text,
	`visibility` text NOT NULL DEFAULT 'internal' CHECK (`visibility` IN ('internal', 'customer')),
	`payload_json` text NOT NULL DEFAULT '{}',
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `event_log_created_idx` ON `event_log` (`created_at`);
--> statement-breakpoint
CREATE TABLE `agent_schedule` (
	`id` text PRIMARY KEY NOT NULL,
	`agent_id` text NOT NULL REFERENCES `agent`(`id`),
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`title` text NOT NULL CHECK (length(trim(`title`)) > 0),
	`body` text NOT NULL DEFAULT '',
	`cron` text NOT NULL,
	`kind` text NOT NULL CHECK (`kind` IN ('expectation', 'issue')),
	`enabled` integer NOT NULL DEFAULT 1,
	`next_run_at` text,
	`last_run_at` text,
	`last_result` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`version` integer NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE INDEX `agent_schedule_due_idx` ON `agent_schedule` (`enabled`, `next_run_at`);
