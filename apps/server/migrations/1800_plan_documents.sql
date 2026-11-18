-- WP-8: müşteri planı / teknik plan belge türleri ve müşteri planı kalemleri. Numara bandı 1800-1899.
-- `document` korunan tablo değildir; `kind` CHECK'ini genişletmek için yeniden yaratılır (foreign_keys=OFF, migrate sarmalayıcısı;
-- tetikleyiciler sarmalayıcıda düşürülüp triggers.sql'den yeniden kurulur).
CREATE TABLE `document__v2` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`title` text NOT NULL CHECK (length(trim(`title`)) > 0),
	`status` text NOT NULL DEFAULT 'draft' CHECK (`status` IN ('draft','published')),
	`visibility` text NOT NULL DEFAULT 'internal' CHECK (`visibility` IN ('internal','customer')),
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`version` integer NOT NULL DEFAULT 1,
	`archived_at` text,
	`created_by` text NOT NULL,
	`kind` text NOT NULL DEFAULT 'belge' CHECK (`kind` IN ('belge','mimari','adr','plan','rapor','diger','musteri_plani','teknik_plan')),
	`book` text NOT NULL DEFAULT '',
	`parent_id` text REFERENCES `document`(`id`),
	`format` text NOT NULL DEFAULT 'markdown' CHECK (`format` IN ('markdown','tiptap')),
	`current_version` integer NOT NULL DEFAULT 1,
	`source_path` text,
	`source_sha` text,
	`synced_version` integer,
	`sync_state` text NOT NULL DEFAULT 'none' CHECK (`sync_state` IN ('none','clean','conflict')),
	`pending_source_sha` text
);
--> statement-breakpoint
INSERT INTO `document__v2` (`id`, `key`, `project_id`, `title`, `status`, `visibility`, `created_at`, `updated_at`, `version`, `archived_at`, `created_by`, `kind`, `book`, `parent_id`, `format`, `current_version`, `source_path`, `source_sha`, `synced_version`, `sync_state`, `pending_source_sha`)
SELECT `id`, `key`, `project_id`, `title`, `status`, `visibility`, `created_at`, `updated_at`, `version`, `archived_at`, `created_by`, `kind`, `book`, `parent_id`, `format`, `current_version`, `source_path`, `source_sha`, `synced_version`, `sync_state`, `pending_source_sha` FROM `document`;
--> statement-breakpoint
DROP TABLE `document`;
--> statement-breakpoint
ALTER TABLE `document__v2` RENAME TO `document`;
--> statement-breakpoint
CREATE UNIQUE INDEX `document_project_key_uq` ON `document` (`project_id`, `key`);
--> statement-breakpoint
CREATE UNIQUE INDEX `document_source_path_uq` ON `document` (`project_id`, `source_path`) WHERE `source_path` IS NOT NULL;
--> statement-breakpoint
CREATE INDEX `document_project_status_idx` ON `document` (`project_id`, `status`, `updated_at` DESC);
--> statement-breakpoint
-- Projede en çok bir müşteri planı ve bir teknik plan (arşivlenmemiş).
CREATE UNIQUE INDEX `document_plan_kind_uq` ON `document` (`project_id`, `kind`) WHERE `kind` IN ('musteri_plani','teknik_plan') AND `archived_at` IS NULL;
--> statement-breakpoint
-- Müşteri planı kalemi: müşteri dilinde ne teslim edilecek; teknik kayıtlara (faz, ister, iş, belge) bağlanır.
CREATE TABLE `plan_item` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`position` integer NOT NULL DEFAULT 0,
	`title` text NOT NULL CHECK (length(trim(`title`)) > 0),
	`detail` text NOT NULL DEFAULT '',
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`version` integer NOT NULL DEFAULT 1,
	`created_by` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `plan_item_project_idx` ON `plan_item` (`project_id`, `position`);
--> statement-breakpoint
CREATE TABLE `plan_item_link` (
	`item_id` text NOT NULL REFERENCES `plan_item`(`id`),
	`target_type` text NOT NULL CHECK (`target_type` IN ('phase','requirement','issue','document')),
	`target_id` text NOT NULL,
	PRIMARY KEY (`item_id`, `target_type`, `target_id`)
);
--> statement-breakpoint
CREATE INDEX `plan_item_link_target_idx` ON `plan_item_link` (`target_type`, `target_id`);
