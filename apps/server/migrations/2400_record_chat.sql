-- Kayıt sohbeti: her kayıt (iş, soru, spec, diyagram, onay, belge, ister) için kendi sohbet kanalı (`kind = 'record'`).
-- Numara aralığı 2400-2499. `chat_channel` korunan tablo değildir; CHECK değiştirmek için yeniden yaratılır (foreign_keys=OFF, migrate sarmalayıcısı).
CREATE TABLE `chat_channel__v3` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`project_id` text REFERENCES `project`(`id`),
	`agent_id` text REFERENCES `agent`(`id`),
	`created_at` text NOT NULL,
	`record_type` text CHECK (`record_type` IS NULL OR `record_type` IN ('issue', 'question', 'spec', 'diagram', 'approval', 'document', 'requirement')),
	`record_id` text,
	CHECK (
		(`kind` = 'project' AND `project_id` IS NOT NULL AND `agent_id` IS NULL AND `record_type` IS NULL AND `record_id` IS NULL)
		OR (`kind` = 'dm' AND `agent_id` IS NOT NULL AND `project_id` IS NULL AND `record_type` IS NULL AND `record_id` IS NULL)
		OR (`kind` = 'general' AND `project_id` IS NULL AND `agent_id` IS NULL AND `record_type` IS NULL AND `record_id` IS NULL)
		OR (`kind` = 'record' AND `project_id` IS NOT NULL AND `agent_id` IS NULL AND `record_type` IS NOT NULL AND `record_id` IS NOT NULL)
	)
);
--> statement-breakpoint
INSERT INTO `chat_channel__v3` (`id`, `kind`, `project_id`, `agent_id`, `created_at`) SELECT `id`, `kind`, `project_id`, `agent_id`, `created_at` FROM `chat_channel`;
--> statement-breakpoint
DROP TABLE `chat_channel`;
--> statement-breakpoint
ALTER TABLE `chat_channel__v3` RENAME TO `chat_channel`;
--> statement-breakpoint
CREATE UNIQUE INDEX `chat_channel_project_uq` ON `chat_channel` (`project_id`) WHERE `kind` = 'project';
--> statement-breakpoint
CREATE UNIQUE INDEX `chat_channel_dm_uq` ON `chat_channel` (`agent_id`) WHERE `kind` = 'dm';
--> statement-breakpoint
CREATE UNIQUE INDEX `chat_channel_general_uq` ON `chat_channel` (`kind`) WHERE `kind` = 'general';
--> statement-breakpoint
CREATE UNIQUE INDEX `chat_channel_record_uq` ON `chat_channel` (`record_type`, `record_id`) WHERE `kind` = 'record';
