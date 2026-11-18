-- B1 çekirdek kaynaklar (spec-0001 §6.2, §20.1-20.3, §20.7, §20.9; T-14). Elle gözden geçirilen SQL; tetikleyiciler triggers.sql'de.
-- Taban: id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by.
-- Zaman ISO 8601 UTC. `start`/`end`/`from`/`to`/`by` sütunları tırnaklıdır (SQLite anahtar sözcükleri).
-- Korunan tablolar (spec_version, gate_result, signature, question_answer) bu dosyada bir kez yaratılır; sonrası yalnız ADD COLUMN (§14.1).

CREATE TABLE `project` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL CHECK (length(`code`) BETWEEN 2 AND 5 AND `code` NOT GLOB '*[^A-Z]*'),
	`title` text NOT NULL CHECK (length(trim(`title`)) > 0),
	`description` text NOT NULL DEFAULT '',
	`status` text NOT NULL DEFAULT 'active' CHECK (`status` IN ('active','paused','done','archived')),
	`start_date` text NOT NULL,
	`target_date` text NOT NULL,
	`active_phase_id` text REFERENCES `phase`(`id`),
	`visibility` text NOT NULL DEFAULT 'internal' CHECK (`visibility` IN ('internal','customer')),
	`customer_name` text NOT NULL DEFAULT '',
	`color` text NOT NULL DEFAULT '#6366f1',
	`repo` text NOT NULL DEFAULT '',
	`tags` text NOT NULL DEFAULT '[]',
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`version` integer NOT NULL DEFAULT 1,
	`archived_at` text,
	`created_by` text NOT NULL DEFAULT 'ceo',
	CHECK (`target_date` >= `start_date`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `project_code_uq` ON `project` (`code`);
--> statement-breakpoint
CREATE TABLE `project_key_alias` (
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`old_code` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `project_key_alias_old_code_uq` ON `project_key_alias` (`old_code`);
--> statement-breakpoint
CREATE TABLE `project_link` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`label` text NOT NULL,
	`url` text NOT NULL CHECK (`url` LIKE 'https://%')
);
--> statement-breakpoint
CREATE INDEX `project_link_project_idx` ON `project_link` (`project_id`);
--> statement-breakpoint
CREATE TABLE `phase` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`title` text NOT NULL CHECK (length(trim(`title`)) > 0),
	`status` text NOT NULL CHECK (`status` IN ('planned','active','done')),
	`visibility` text NOT NULL DEFAULT 'internal' CHECK (`visibility` IN ('internal','customer')),
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`version` integer NOT NULL DEFAULT 1,
	`archived_at` text,
	`created_by` text NOT NULL,
	`start` text NOT NULL,
	`end` text NOT NULL,
	`progress` integer NOT NULL DEFAULT 0 CHECK (`progress` BETWEEN 0 AND 100),
	`customer_summary` text NOT NULL DEFAULT '',
	CHECK (`end` >= `start`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `phase_project_key_uq` ON `phase` (`project_id`, `key`);
--> statement-breakpoint
CREATE INDEX `phase_project_status_idx` ON `phase` (`project_id`, `status`, `updated_at` DESC);
--> statement-breakpoint
CREATE TABLE `issue_state` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`slug` text NOT NULL CHECK (`slug` IN ('backlog','todo','doing','review','done','blocked','canceled')),
	`name` text NOT NULL,
	`color` text NOT NULL,
	`position` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `issue_state_project_slug_uq` ON `issue_state` (`project_id`, `slug`);
--> statement-breakpoint
CREATE TABLE `label` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`name` text NOT NULL COLLATE NOCASE CHECK (length(trim(`name`)) > 0),
	`color` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `label_project_name_uq` ON `label` (`project_id`, `name`);
--> statement-breakpoint
CREATE TABLE `cycle` (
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
	`start` text NOT NULL,
	`end` text NOT NULL,
	`description` text NOT NULL DEFAULT '',
	CHECK (`end` >= `start`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cycle_project_key_uq` ON `cycle` (`project_id`, `key`);
--> statement-breakpoint
CREATE INDEX `cycle_project_status_idx` ON `cycle` (`project_id`, `status`, `updated_at` DESC);
--> statement-breakpoint
CREATE TABLE `module` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`phase_id` text REFERENCES `phase`(`id`),
	`title` text NOT NULL CHECK (length(trim(`title`)) > 0),
	`status` text NOT NULL DEFAULT 'planned' CHECK (`status` IN ('planned','active','paused','done')),
	`visibility` text NOT NULL DEFAULT 'internal' CHECK (`visibility` IN ('internal','customer')),
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`version` integer NOT NULL DEFAULT 1,
	`archived_at` text,
	`created_by` text NOT NULL,
	`start` text NOT NULL,
	`end` text NOT NULL,
	`description` text NOT NULL DEFAULT '',
	`lead` text,
	CHECK (`end` >= `start`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `module_project_key_uq` ON `module` (`project_id`, `key`);
--> statement-breakpoint
CREATE INDEX `module_project_status_idx` ON `module` (`project_id`, `status`, `updated_at` DESC);
--> statement-breakpoint
CREATE TABLE `spec` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`phase_id` text REFERENCES `phase`(`id`),
	`title` text NOT NULL CHECK (length(trim(`title`)) > 0),
	`status` text NOT NULL DEFAULT 'draft' CHECK (`status` IN ('draft','review','awaiting_signature','signed','changes_requested','rejected')),
	`visibility` text NOT NULL DEFAULT 'internal' CHECK (`visibility` IN ('internal','customer')),
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`version` integer NOT NULL DEFAULT 1,
	`archived_at` text,
	`created_by` text NOT NULL,
	`lane` integer NOT NULL CHECK (`lane` IN (0,1,2,3)),
	`current_version` integer NOT NULL DEFAULT 1,
	`version_label` text NOT NULL DEFAULT '0.1',
	`decision_id` text REFERENCES `decision`(`id`),
	`author` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `spec_project_key_uq` ON `spec` (`project_id`, `key`);
--> statement-breakpoint
CREATE UNIQUE INDEX `spec_key_uq` ON `spec` (`key`);
--> statement-breakpoint
CREATE INDEX `spec_project_status_idx` ON `spec` (`project_id`, `status`, `updated_at` DESC);
--> statement-breakpoint
CREATE TABLE `spec_version` (
	`spec_id` text NOT NULL REFERENCES `spec`(`id`),
	`n` integer NOT NULL,
	`label` text NOT NULL,
	`body` text NOT NULL,
	`body_hash` text NOT NULL,
	`summary` text NOT NULL DEFAULT '',
	`author` text NOT NULL,
	`author_token_id` text,
	`created_at` text NOT NULL,
	PRIMARY KEY (`spec_id`, `n`)
);
--> statement-breakpoint
CREATE TABLE `spec_gate` (
	`spec_id` text NOT NULL REFERENCES `spec`(`id`),
	`gate` text NOT NULL CHECK (`gate` IN ('spec-critic','appsec','architecture-board')),
	`required` integer NOT NULL DEFAULT 1 CHECK (`required` IN (0,1)),
	`source` text NOT NULL DEFAULT 'lane' CHECK (`source` IN ('lane','added')),
	PRIMARY KEY (`spec_id`, `gate`)
);
--> statement-breakpoint
CREATE TABLE `gate_result` (
	`id` text PRIMARY KEY NOT NULL,
	`spec_id` text NOT NULL,
	`version_n` integer NOT NULL,
	`gate` text NOT NULL CHECK (`gate` IN ('spec-critic','appsec','architecture-board')),
	`status` text NOT NULL CHECK (`status` IN ('passed','failed')),
	`by` text NOT NULL,
	`token_id` text,
	`at` text NOT NULL,
	`note` text,
	FOREIGN KEY (`spec_id`, `version_n`) REFERENCES `spec_version`(`spec_id`, `n`)
);
--> statement-breakpoint
CREATE INDEX `gate_result_latest_idx` ON `gate_result` (`spec_id`, `version_n`, `gate`, `at` DESC);
--> statement-breakpoint
CREATE TABLE `spec_finding` (
	`id` text PRIMARY KEY NOT NULL,
	`spec_id` text NOT NULL REFERENCES `spec`(`id`),
	`version_n` integer NOT NULL,
	`gate` text NOT NULL,
	`severity` text NOT NULL CHECK (`severity` IN ('blocker','major','minor')),
	`text` text NOT NULL,
	`open` integer NOT NULL DEFAULT 1 CHECK (`open` IN (0,1)),
	`closed_at` text,
	`closed_by` text
);
--> statement-breakpoint
CREATE INDEX `spec_finding_open_idx` ON `spec_finding` (`spec_id`, `open`);
--> statement-breakpoint
CREATE TABLE `signature` (
	`id` text PRIMARY KEY NOT NULL,
	`spec_id` text NOT NULL,
	`version_n` integer NOT NULL,
	`body_hash` text NOT NULL,
	`credential_id` text NOT NULL REFERENCES `webauthn_credential`(`id`),
	`authenticator_data` blob NOT NULL,
	`client_data_json` blob NOT NULL,
	`sig` blob NOT NULL,
	`nonce` text NOT NULL,
	`rp_id` text NOT NULL,
	`origin` text NOT NULL,
	`at` text NOT NULL,
	`revoked_at` text,
	`revoked_reason` text,
	FOREIGN KEY (`spec_id`, `version_n`) REFERENCES `spec_version`(`spec_id`, `n`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `signature_active_uq` ON `signature` (`spec_id`, `version_n`) WHERE `revoked_at` IS NULL;
--> statement-breakpoint
CREATE TABLE `question` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`phase_id` text REFERENCES `phase`(`id`),
	`title` text NOT NULL CHECK (length(trim(`title`)) > 0),
	`status` text NOT NULL DEFAULT 'open' CHECK (`status` IN ('open','answered','withdrawn','converted')),
	`visibility` text NOT NULL DEFAULT 'internal' CHECK (`visibility` IN ('internal','customer')),
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`version` integer NOT NULL DEFAULT 1,
	`archived_at` text,
	`created_by` text NOT NULL,
	`body` text NOT NULL DEFAULT '',
	`asked_by` text NOT NULL,
	`recommendation` text,
	`source` text,
	`message_id` text,
	`withdrawn_reason` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `question_project_key_uq` ON `question` (`project_id`, `key`);
--> statement-breakpoint
CREATE INDEX `question_project_status_idx` ON `question` (`project_id`, `status`, `updated_at` DESC);
--> statement-breakpoint
CREATE TABLE `question_option` (
	`id` text PRIMARY KEY NOT NULL,
	`question_id` text NOT NULL REFERENCES `question`(`id`) ON DELETE CASCADE,
	`label` text NOT NULL,
	`pros` text,
	`cons` text,
	`position` integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE `question_answer` (
	`question_id` text PRIMARY KEY NOT NULL REFERENCES `question`(`id`),
	`seq` integer NOT NULL,
	`option_id` text REFERENCES `question_option`(`id`),
	`custom` text,
	`comment` text,
	`by` text NOT NULL CHECK (`by` = 'ceo'),
	`at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `question_answer_seq_uq` ON `question_answer` (`seq`);
--> statement-breakpoint
CREATE TABLE `decision` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`phase_id` text REFERENCES `phase`(`id`),
	`title` text NOT NULL CHECK (length(trim(`title`)) > 0),
	`status` text NOT NULL DEFAULT 'proposed' CHECK (`status` IN ('proposed','accepted','superseded')),
	`visibility` text NOT NULL DEFAULT 'internal' CHECK (`visibility` IN ('internal','customer')),
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`version` integer NOT NULL DEFAULT 1,
	`archived_at` text,
	`created_by` text NOT NULL,
	`context` text NOT NULL DEFAULT '',
	`chosen_option_id` text,
	`superseded_by` text REFERENCES `decision`(`id`),
	`question_id` text REFERENCES `question`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `decision_project_key_uq` ON `decision` (`project_id`, `key`);
--> statement-breakpoint
CREATE INDEX `decision_project_status_idx` ON `decision` (`project_id`, `status`, `updated_at` DESC);
--> statement-breakpoint
CREATE TABLE `decision_option` (
	`id` text PRIMARY KEY NOT NULL,
	`decision_id` text NOT NULL REFERENCES `decision`(`id`),
	`label` text NOT NULL,
	`pros` text,
	`cons` text,
	`position` integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE `issue` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`phase_id` text REFERENCES `phase`(`id`),
	`title` text NOT NULL CHECK (length(trim(`title`)) > 0),
	`status` text NOT NULL CHECK (`status` IN ('backlog','todo','doing','review','done','blocked','canceled')),
	`visibility` text NOT NULL DEFAULT 'internal' CHECK (`visibility` IN ('internal','customer')),
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`version` integer NOT NULL DEFAULT 1,
	`archived_at` text,
	`created_by` text NOT NULL,
	`sequence` integer NOT NULL,
	`body` text NOT NULL DEFAULT '',
	`state_id` text NOT NULL REFERENCES `issue_state`(`id`),
	`priority` text NOT NULL DEFAULT 'none' CHECK (`priority` IN ('urgent','high','medium','low','none')),
	`assignee` text CHECK (`assignee` IS NULL OR `assignee` = 'ceo' OR (length(`assignee`) BETWEEN 2 AND 40 AND `assignee` GLOB '[a-z]*' AND `assignee` NOT GLOB '*[^a-z0-9-]*')),
	`cycle_id` text REFERENCES `cycle`(`id`) ON DELETE SET NULL,
	`parent_id` text REFERENCES `issue`(`id`),
	`spec_ref` text REFERENCES `spec`(`id`),
	`start_date` text,
	`due` text,
	`estimate` real NOT NULL DEFAULT 0,
	`paused` integer NOT NULL DEFAULT 0 CHECK (`paused` IN (0,1)),
	`blocked_by_spec_id` text REFERENCES `spec`(`id`),
	`blocked_prev_status` text CHECK (`blocked_prev_status` IS NULL OR `blocked_prev_status` IN ('backlog','todo','doing','review','done','blocked','canceled'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `issue_project_key_uq` ON `issue` (`project_id`, `key`);
--> statement-breakpoint
CREATE INDEX `issue_project_status_idx` ON `issue` (`project_id`, `status`, `updated_at` DESC);
--> statement-breakpoint
CREATE INDEX `issue_spec_ref_idx` ON `issue` (`spec_ref`);
--> statement-breakpoint
CREATE INDEX `issue_parent_idx` ON `issue` (`parent_id`);
--> statement-breakpoint
CREATE INDEX `issue_cycle_idx` ON `issue` (`cycle_id`);
--> statement-breakpoint
CREATE INDEX `issue_blocked_by_spec_idx` ON `issue` (`blocked_by_spec_id`);
--> statement-breakpoint
CREATE TABLE `issue_label` (
	`issue_id` text NOT NULL REFERENCES `issue`(`id`) ON DELETE CASCADE,
	`label_id` text NOT NULL REFERENCES `label`(`id`) ON DELETE CASCADE,
	PRIMARY KEY (`issue_id`, `label_id`)
);
--> statement-breakpoint
CREATE TABLE `issue_module` (
	`issue_id` text NOT NULL REFERENCES `issue`(`id`) ON DELETE CASCADE,
	`module_id` text NOT NULL REFERENCES `module`(`id`) ON DELETE CASCADE,
	PRIMARY KEY (`issue_id`, `module_id`)
);
--> statement-breakpoint
CREATE TABLE `issue_relation` (
	`id` text PRIMARY KEY NOT NULL,
	`from_id` text NOT NULL REFERENCES `issue`(`id`),
	`to_id` text NOT NULL REFERENCES `issue`(`id`),
	`type` text NOT NULL CHECK (`type` IN ('blocks','blocked_by','relates','duplicate')),
	CHECK (`from_id` <> `to_id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `issue_relation_uq` ON `issue_relation` (`from_id`, `to_id`, `type`);
--> statement-breakpoint
CREATE TABLE `issue_activity` (
	`id` text PRIMARY KEY NOT NULL,
	`issue_id` text NOT NULL REFERENCES `issue`(`id`),
	`at` text NOT NULL,
	`actor` text NOT NULL,
	`kind` text NOT NULL CHECK (`kind` IN ('created','updated','comment','relation','archived')),
	`field` text,
	`from` text,
	`to` text,
	`text` text,
	`visibility` text NOT NULL CHECK (`visibility` IN ('internal','customer'))
);
--> statement-breakpoint
CREATE INDEX `issue_activity_issue_idx` ON `issue_activity` (`issue_id`, `at`);
--> statement-breakpoint
CREATE TABLE `comment` (
	`id` text PRIMARY KEY NOT NULL,
	`record_type` text NOT NULL CHECK (`record_type` IN ('issue','question','decision','spec')),
	`record_id` text NOT NULL,
	`author` text NOT NULL,
	`text` text NOT NULL CHECK (length(trim(`text`)) > 0),
	`at` text NOT NULL,
	`visibility` text NOT NULL CHECK (`visibility` IN ('internal','customer'))
);
--> statement-breakpoint
CREATE INDEX `comment_record_idx` ON `comment` (`record_type`, `record_id`, `at`);
--> statement-breakpoint
CREATE TABLE `approval` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`phase_id` text REFERENCES `phase`(`id`),
	`title` text NOT NULL CHECK (length(trim(`title`)) > 0),
	`status` text NOT NULL DEFAULT 'pending' CHECK (`status` IN ('pending','approved','rejected')),
	`visibility` text NOT NULL DEFAULT 'internal' CHECK (`visibility` IN ('internal','customer')),
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`version` integer NOT NULL DEFAULT 1,
	`archived_at` text,
	`created_by` text NOT NULL,
	`type` text NOT NULL CHECK (`type` IN ('imza','push','deploy','silme')),
	`action` text NOT NULL DEFAULT '',
	`impact` text NOT NULL DEFAULT '',
	`reversible` integer NOT NULL DEFAULT 1 CHECK (`reversible` IN (0,1)),
	`evidence` text NOT NULL DEFAULT '[]',
	`requested_by` text NOT NULL,
	`spec_id` text REFERENCES `spec`(`id`),
	`version_n` integer,
	`decided_by` text,
	`decided_at` text,
	`decision_note` text,
	`assertion_json` text,
	CHECK (`type` <> 'imza' OR `spec_id` IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `approval_project_key_uq` ON `approval` (`project_id`, `key`);
--> statement-breakpoint
CREATE INDEX `approval_project_status_idx` ON `approval` (`project_id`, `status`, `updated_at` DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX `approval_pending_sign_uq` ON `approval` (`spec_id`) WHERE `status` = 'pending' AND `type` = 'imza';
--> statement-breakpoint
CREATE TABLE `expectation` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`phase_id` text REFERENCES `phase`(`id`),
	`title` text NOT NULL CHECK (length(trim(`title`)) > 0),
	`status` text NOT NULL DEFAULT 'open' CHECK (`status` IN ('open','done')),
	`visibility` text NOT NULL DEFAULT 'internal' CHECK (`visibility` IN ('internal','customer')),
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`version` integer NOT NULL DEFAULT 1,
	`archived_at` text,
	`created_by` text NOT NULL,
	`description` text NOT NULL DEFAULT '',
	`how` text,
	`source` text,
	`issue_id` text REFERENCES `issue`(`id`),
	`note` text,
	`done_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `expectation_project_key_uq` ON `expectation` (`project_id`, `key`);
--> statement-breakpoint
CREATE INDEX `expectation_project_status_idx` ON `expectation` (`project_id`, `status`, `updated_at` DESC);
--> statement-breakpoint
CREATE TABLE `agent_cursor` (
	`agent_id` text NOT NULL REFERENCES `agent`(`id`),
	`kind` text NOT NULL CHECK (`kind` IN ('answers')),
	`last_seq` integer NOT NULL DEFAULT 0,
	PRIMARY KEY (`agent_id`, `kind`)
);
--> statement-breakpoint
CREATE TABLE `record_link` (
	`id` text PRIMARY KEY NOT NULL,
	`from_type` text NOT NULL,
	`from_id` text NOT NULL,
	`to_type` text NOT NULL,
	`to_id` text NOT NULL,
	`kind` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `record_link_uq` ON `record_link` (`from_type`, `from_id`, `to_type`, `to_id`, `kind`);
--> statement-breakpoint
CREATE INDEX `record_link_to_idx` ON `record_link` (`to_type`, `to_id`, `kind`);
--> statement-breakpoint
-- notification: `project_id` FK'si (B0'da FK'siz bırakılmıştı; tablo korumalı değil, yeniden yaratılır). Veri korunur.
CREATE TABLE `notification_new` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL CHECK (`kind` IN ('soru','onay','bildirim','beklenen')),
	`title` text NOT NULL CHECK (length(trim(`title`)) > 0),
	`meta` text NOT NULL DEFAULT '',
	`project_id` text REFERENCES `project`(`id`),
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
INSERT INTO `notification_new` (`id`, `kind`, `title`, `meta`, `project_id`, `record_type`, `record_id`, `to_path`, `tone`, `urgent`, `visibility`, `created_at`, `read_at`)
	SELECT `id`, `kind`, `title`, `meta`, NULL, `record_type`, `record_id`, `to_path`, `tone`, `urgent`, `visibility`, `created_at`, `read_at` FROM `notification`;
--> statement-breakpoint
DROP TABLE `notification`;
--> statement-breakpoint
ALTER TABLE `notification_new` RENAME TO `notification`;
--> statement-breakpoint
CREATE INDEX `notification_read_created_idx` ON `notification` (`read_at`, `created_at` DESC);
--> statement-breakpoint
CREATE INDEX `notification_project_idx` ON `notification` (`project_id`);
