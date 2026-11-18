-- WP-3: planlama kayıtları (iş paketi, amaç, teslim, ister, risk, rapor). Faz tablosu 0003'te vardır.
-- Yalnız YENİ tablolar (genişlet-daralt). Aralık 0401-0499 WP-3'e ayrılmıştır. Liste alanları (hedefler, kabul ölçütleri,
-- ekler) JSON dizisi olarak durur; serbest metin sunucuda süzülür.
CREATE TABLE `work_package` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`phase_id` text REFERENCES `phase`(`id`),
	`title` text NOT NULL CHECK (length(trim(`title`)) > 0),
	`status` text NOT NULL DEFAULT 'planned' CHECK (`status` IN ('planned','active','done')),
	`visibility` text NOT NULL DEFAULT 'internal' CHECK (`visibility` IN ('internal','customer')),
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`version` integer NOT NULL DEFAULT 1,
	`archived_at` text,
	`created_by` text NOT NULL,
	`description` text NOT NULL DEFAULT '',
	`paused` integer NOT NULL DEFAULT 0 CHECK (`paused` IN (0,1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `work_package_project_key_uq` ON `work_package` (`project_id`, `key`);
--> statement-breakpoint
CREATE INDEX `work_package_project_updated_idx` ON `work_package` (`project_id`, `updated_at` DESC);
--> statement-breakpoint
CREATE TABLE `goal` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`phase_id` text REFERENCES `phase`(`id`),
	`title` text NOT NULL CHECK (length(trim(`title`)) > 0),
	`status` text NOT NULL DEFAULT 'active' CHECK (`status` IN ('active')),
	`visibility` text NOT NULL DEFAULT 'internal' CHECK (`visibility` IN ('internal','customer')),
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`version` integer NOT NULL DEFAULT 1,
	`archived_at` text,
	`created_by` text NOT NULL,
	`purpose` text NOT NULL DEFAULT '',
	`objectives` text NOT NULL DEFAULT '[]',
	`principles` text NOT NULL DEFAULT '[]',
	`success_criteria` text NOT NULL DEFAULT '[]'
);
--> statement-breakpoint
CREATE UNIQUE INDEX `goal_project_uq` ON `goal` (`project_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `goal_project_key_uq` ON `goal` (`project_id`, `key`);
--> statement-breakpoint
CREATE TABLE `delivery` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`phase_id` text REFERENCES `phase`(`id`),
	`title` text NOT NULL CHECK (length(trim(`title`)) > 0),
	`status` text NOT NULL DEFAULT 'planned' CHECK (`status` IN ('planned','in_review','delivered','failed')),
	`visibility` text NOT NULL DEFAULT 'internal' CHECK (`visibility` IN ('internal','customer')),
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`version` integer NOT NULL DEFAULT 1,
	`archived_at` text,
	`created_by` text NOT NULL,
	`repo` text NOT NULL DEFAULT '',
	`pr` text,
	`ci` text NOT NULL DEFAULT 'none' CHECK (`ci` IN ('passed','failed','running','none')),
	`release_version` text NOT NULL DEFAULT '',
	`release_notes` text NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE UNIQUE INDEX `delivery_project_key_uq` ON `delivery` (`project_id`, `key`);
--> statement-breakpoint
CREATE INDEX `delivery_project_updated_idx` ON `delivery` (`project_id`, `updated_at` DESC);
--> statement-breakpoint
CREATE TABLE `delivery_issue` (
	`delivery_id` text NOT NULL REFERENCES `delivery`(`id`),
	`issue_id` text NOT NULL REFERENCES `issue`(`id`),
	PRIMARY KEY (`delivery_id`, `issue_id`)
);
--> statement-breakpoint
CREATE INDEX `delivery_issue_issue_idx` ON `delivery_issue` (`issue_id`);
--> statement-breakpoint
CREATE TABLE `requirement` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`phase_id` text REFERENCES `phase`(`id`),
	`title` text NOT NULL CHECK (length(trim(`title`)) > 0),
	`status` text NOT NULL DEFAULT 'new' CHECK (`status` IN ('new','planned','in_progress','delivered','rejected')),
	`visibility` text NOT NULL DEFAULT 'internal' CHECK (`visibility` IN ('internal','customer')),
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`version` integer NOT NULL DEFAULT 1,
	`archived_at` text,
	`created_by` text NOT NULL,
	`goal_id` text REFERENCES `goal`(`id`),
	`objective_index` integer CHECK (`objective_index` IS NULL OR `objective_index` >= 0),
	`delivery_id` text REFERENCES `delivery`(`id`),
	`acceptance` text NOT NULL DEFAULT '[]',
	`requested_by` text NOT NULL DEFAULT 'ceo'
);
--> statement-breakpoint
CREATE UNIQUE INDEX `requirement_project_key_uq` ON `requirement` (`project_id`, `key`);
--> statement-breakpoint
CREATE INDEX `requirement_project_updated_idx` ON `requirement` (`project_id`, `updated_at` DESC);
--> statement-breakpoint
CREATE INDEX `requirement_goal_idx` ON `requirement` (`goal_id`);
--> statement-breakpoint
CREATE TABLE `risk` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`phase_id` text REFERENCES `phase`(`id`),
	`title` text NOT NULL CHECK (length(trim(`title`)) > 0),
	`status` text NOT NULL DEFAULT 'open' CHECK (`status` IN ('open','mitigating','accepted','closed')),
	`visibility` text NOT NULL DEFAULT 'internal' CHECK (`visibility` IN ('internal','customer')),
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`version` integer NOT NULL DEFAULT 1,
	`archived_at` text,
	`created_by` text NOT NULL,
	`probability` integer NOT NULL CHECK (`probability` BETWEEN 1 AND 5),
	`impact` integer NOT NULL CHECK (`impact` BETWEEN 1 AND 5),
	`mitigation` text NOT NULL DEFAULT '',
	`owner_id` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `risk_project_key_uq` ON `risk` (`project_id`, `key`);
--> statement-breakpoint
CREATE INDEX `risk_project_updated_idx` ON `risk` (`project_id`, `updated_at` DESC);
--> statement-breakpoint
CREATE TABLE `report` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`phase_id` text REFERENCES `phase`(`id`),
	`title` text NOT NULL CHECK (length(trim(`title`)) > 0),
	`status` text NOT NULL DEFAULT 'unread' CHECK (`status` IN ('unread','read')),
	`visibility` text NOT NULL DEFAULT 'internal' CHECK (`visibility` IN ('internal','customer')),
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`version` integer NOT NULL DEFAULT 1,
	`archived_at` text,
	`created_by` text NOT NULL,
	`author_id` text NOT NULL,
	`body` text NOT NULL DEFAULT '',
	`attachments` text NOT NULL DEFAULT '[]',
	`read_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `report_project_key_uq` ON `report` (`project_id`, `key`);
--> statement-breakpoint
CREATE INDEX `report_project_updated_idx` ON `report` (`project_id`, `updated_at` DESC);
