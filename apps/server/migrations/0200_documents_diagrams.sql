-- B3 belge ve diyagram sürümleri (spec-0003 §4). Elle gözden geçirilen SQL; tetikleyiciler triggers.sql'de.
-- Numara bandı 0200-0299 (paralel fazlarla çakışmaz). Belge ve diyagram gövdesi sürümde durur; sürüm değiştirilemez.

CREATE TABLE `document` (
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
	`kind` text NOT NULL DEFAULT 'belge' CHECK (`kind` IN ('belge','mimari','adr','plan','rapor','diger')),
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
CREATE UNIQUE INDEX `document_project_key_uq` ON `document` (`project_id`, `key`);
--> statement-breakpoint
CREATE UNIQUE INDEX `document_source_path_uq` ON `document` (`project_id`, `source_path`) WHERE `source_path` IS NOT NULL;
--> statement-breakpoint
CREATE INDEX `document_project_status_idx` ON `document` (`project_id`, `status`, `updated_at` DESC);
--> statement-breakpoint
CREATE TABLE `document_version` (
	`document_id` text NOT NULL REFERENCES `document`(`id`),
	`n` integer NOT NULL,
	`format` text NOT NULL CHECK (`format` IN ('markdown','tiptap')),
	`body` text NOT NULL,
	`body_hash` text NOT NULL,
	`search_text` text NOT NULL DEFAULT '',
	`summary` text NOT NULL DEFAULT '',
	`author` text NOT NULL,
	`source` text NOT NULL CHECK (`source` IN ('ui','agent','repo','import','proposal')),
	`created_at` text NOT NULL,
	PRIMARY KEY (`document_id`, `n`)
);
--> statement-breakpoint
CREATE TABLE `document_comment` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL REFERENCES `document`(`id`),
	`author` text NOT NULL,
	`text` text NOT NULL CHECK (length(trim(`text`)) > 0),
	`at` text NOT NULL,
	`visibility` text NOT NULL DEFAULT 'internal' CHECK (`visibility` IN ('internal','customer')),
	`import_ref` text
);
--> statement-breakpoint
CREATE INDEX `document_comment_doc_idx` ON `document_comment` (`document_id`, `at`);
--> statement-breakpoint
CREATE UNIQUE INDEX `document_comment_import_uq` ON `document_comment` (`document_id`, `import_ref`) WHERE `import_ref` IS NOT NULL;
--> statement-breakpoint
CREATE TABLE `diagram` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`title` text NOT NULL CHECK (length(trim(`title`)) > 0),
	`visibility` text NOT NULL DEFAULT 'internal' CHECK (`visibility` IN ('internal','customer')),
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`version` integer NOT NULL DEFAULT 1,
	`archived_at` text,
	`created_by` text NOT NULL,
	`current_version` integer NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE UNIQUE INDEX `diagram_project_key_uq` ON `diagram` (`project_id`, `key`);
--> statement-breakpoint
CREATE INDEX `diagram_project_idx` ON `diagram` (`project_id`, `updated_at` DESC);
--> statement-breakpoint
CREATE TABLE `diagram_version` (
	`diagram_id` text NOT NULL REFERENCES `diagram`(`id`),
	`n` integer NOT NULL,
	`body` text NOT NULL,
	`body_hash` text NOT NULL,
	`search_text` text NOT NULL DEFAULT '',
	`summary` text NOT NULL DEFAULT '',
	`author` text NOT NULL,
	`source` text NOT NULL CHECK (`source` IN ('ui','agent','import','proposal')),
	`created_at` text NOT NULL,
	PRIMARY KEY (`diagram_id`, `n`)
);
--> statement-breakpoint
CREATE TABLE `diagram_pin` (
	`id` text PRIMARY KEY NOT NULL,
	`diagram_id` text NOT NULL REFERENCES `diagram`(`id`),
	`node_id` text,
	`edge_id` text,
	`question_id` text NOT NULL REFERENCES `question`(`id`),
	`by` text NOT NULL,
	`at` text NOT NULL,
	CHECK ((`node_id` IS NULL) <> (`edge_id` IS NULL))
);
--> statement-breakpoint
CREATE INDEX `diagram_pin_diagram_idx` ON `diagram_pin` (`diagram_id`, `at`);
--> statement-breakpoint
CREATE TABLE `proposal` (
	`id` text PRIMARY KEY NOT NULL,
	`record_type` text NOT NULL CHECK (`record_type` IN ('document','diagram')),
	`record_id` text NOT NULL,
	`base_version` integer NOT NULL,
	`body` text NOT NULL,
	`summary` text NOT NULL DEFAULT '',
	`status` text NOT NULL DEFAULT 'pending' CHECK (`status` IN ('pending','accepted','rejected')),
	`source` text NOT NULL CHECK (`source` IN ('agent','repo')),
	`source_sha` text,
	`by` text NOT NULL,
	`at` text NOT NULL,
	`decided_at` text,
	`decided_version` integer
);
--> statement-breakpoint
CREATE INDEX `proposal_record_idx` ON `proposal` (`record_type`, `record_id`, `status`, `at`);
--> statement-breakpoint
CREATE TABLE `import_map` (
	`source` text NOT NULL,
	`source_id` text NOT NULL,
	`record_type` text NOT NULL,
	`record_id` text NOT NULL,
	`content_hash` text NOT NULL DEFAULT '',
	PRIMARY KEY (`source`, `source_id`)
);
