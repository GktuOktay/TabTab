-- Bildirim tablosu (spec-0001 §6.2, T-8c). B0'da `project` tablosu yok: `project_id` FK'siz (sistem alarmlarında NULL);
-- T-14 FK'yi ekler (bu tablo korumalı değildir, yeniden yaratılabilir). `visibility` zorunlu, varsayılanı yok (F-3).
CREATE TABLE `notification` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL CHECK (`kind` IN ('soru','onay','bildirim','beklenen')),
	`title` text NOT NULL CHECK (length(trim(`title`)) > 0),
	`meta` text NOT NULL DEFAULT '',
	`project_id` text,
	`record_type` text,
	`record_id` text,
	`to_path` text NOT NULL,
	`tone` text CHECK (`tone` IS NULL OR `tone` IN ('success','danger','info','warning','teal')),
	`urgent` integer NOT NULL DEFAULT 0 CHECK (`urgent` IN (0,1)),
	`visibility` text NOT NULL CHECK (`visibility` IN ('internal','customer')),
	`created_at` text NOT NULL,
	`read_at` text
);
--> statement-breakpoint
CREATE INDEX `notification_read_created_idx` ON `notification` (`read_at`, `created_at` DESC);
--> statement-breakpoint
CREATE INDEX `notification_project_idx` ON `notification` (`project_id`);
