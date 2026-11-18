-- WP-7 (sohbet kartları): genel (projesiz) kanal, mesaj ekleri, mesajdan üretilen kayıtların geri bağı.
-- Numara aralığı 1000-1099. `chat_channel` korunan tablo değildir; CHECK değiştirmek için yeniden yaratılır (foreign_keys=OFF, migrate sarmalayıcısı).
CREATE TABLE `chat_channel__v2` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`project_id` text REFERENCES `project`(`id`),
	`agent_id` text REFERENCES `agent`(`id`),
	`created_at` text NOT NULL,
	CHECK ((`kind` = 'project' AND `project_id` IS NOT NULL AND `agent_id` IS NULL) OR (`kind` = 'dm' AND `agent_id` IS NOT NULL AND `project_id` IS NULL) OR (`kind` = 'general' AND `project_id` IS NULL AND `agent_id` IS NULL))
);
--> statement-breakpoint
INSERT INTO `chat_channel__v2` (`id`, `kind`, `project_id`, `agent_id`, `created_at`) SELECT `id`, `kind`, `project_id`, `agent_id`, `created_at` FROM `chat_channel`;
--> statement-breakpoint
DROP TABLE `chat_channel`;
--> statement-breakpoint
ALTER TABLE `chat_channel__v2` RENAME TO `chat_channel`;
--> statement-breakpoint
CREATE UNIQUE INDEX `chat_channel_project_uq` ON `chat_channel` (`project_id`) WHERE `kind` = 'project';
--> statement-breakpoint
CREATE UNIQUE INDEX `chat_channel_dm_uq` ON `chat_channel` (`agent_id`) WHERE `kind` = 'dm';
--> statement-breakpoint
CREATE UNIQUE INDEX `chat_channel_general_uq` ON `chat_channel` (`kind`) WHERE `kind` = 'general';
--> statement-breakpoint
ALTER TABLE `chat_message` ADD COLUMN `attachments` text NOT NULL DEFAULT '[]';
--> statement-breakpoint
CREATE TABLE `chat_message_source` (
	`id` text PRIMARY KEY NOT NULL,
	`message_id` text NOT NULL,
	`record_type` text NOT NULL CHECK (`record_type` IN ('question', 'expectation', 'approval', 'issue', 'document')),
	`record_id` text NOT NULL,
	`record_key` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `chat_message_source_record_uq` ON `chat_message_source` (`record_type`, `record_id`);
--> statement-breakpoint
CREATE INDEX `chat_message_source_msg_idx` ON `chat_message_source` (`message_id`);
