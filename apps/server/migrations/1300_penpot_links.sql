-- WP-9 Penpot bağlantıları: kayıt -> Penpot dosya/ekran bağı ve sunucu tarafı üst veri önbelleği. Yalnız YENİ tablolar. Aralık 1300-1399.
CREATE TABLE `penpot_link` (
	`id` text PRIMARY KEY NOT NULL,
	`record_type` text NOT NULL CHECK (`record_type` IN ('issue','document','diagram','chat_message','question')),
	`record_id` text NOT NULL,
	`anchor` text CHECK (`anchor` IS NULL OR length(`anchor`) <= 80),
	`project_id` text REFERENCES `project`(`id`),
	`url` text NOT NULL CHECK (length(`url`) <= 1000),
	`file_id` text NOT NULL,
	`page_id` text,
	`board_id` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `penpot_link_uq` ON `penpot_link` (`record_type`, `record_id`, COALESCE(`anchor`, ''), `url`);
--> statement-breakpoint
CREATE INDEX `penpot_link_record_idx` ON `penpot_link` (`record_type`, `record_id`);
--> statement-breakpoint
CREATE INDEX `penpot_link_project_idx` ON `penpot_link` (`project_id`, `created_at` DESC);
--> statement-breakpoint
-- Üst veri önbelleği: anahtar `file|page|board`. Küçük resim yalnız sniff edilmiş png/jpeg/webp ve en çok 512 KiB.
CREATE TABLE `penpot_meta` (
	`cache_key` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL CHECK (`status` IN ('ok','unavailable')),
	`file_name` text,
	`page_name` text,
	`board_name` text,
	`thumb` blob CHECK (`thumb` IS NULL OR length(`thumb`) <= 524288),
	`thumb_type` text CHECK (`thumb_type` IS NULL OR `thumb_type` IN ('image/png','image/jpeg','image/webp')),
	`fetched_at` text NOT NULL
);
