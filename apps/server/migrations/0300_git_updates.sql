-- B4 (spec-0004): git bağlantısı (salt okunur), git eylemi (onaya bağlı), güncelleme kaydı, bakım bayrağı.
-- Yalnız YENİ tablolar (genişlet-daralt: mevcut tablolara dokunulmaz). Aralık 0300-0399 B4'e ayrılmıştır.
CREATE TABLE `git_connection` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL UNIQUE REFERENCES `project`(`id`),
	`repo_path` text NOT NULL CHECK (length(`repo_path`) BETWEEN 1 AND 1024),
	`default_branch` text NOT NULL DEFAULT 'main',
	`mode` text NOT NULL DEFAULT 'poll' CHECK (`mode` IN ('poll','webhook')),
	`webhook_secret` text,
	`is_product` integer NOT NULL DEFAULT 0 CHECK (`is_product` IN (0,1)),
	`last_sync_at` text,
	`last_error` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`version` integer NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE TABLE `git_commit` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`sha` text NOT NULL CHECK (length(`sha`) BETWEEN 7 AND 64),
	`author` text NOT NULL,
	`authored_at` text NOT NULL,
	`subject` text NOT NULL,
	`branch` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `git_commit_project_sha_uq` ON `git_commit` (`project_id`, `sha`);
--> statement-breakpoint
CREATE INDEX `git_commit_project_time_idx` ON `git_commit` (`project_id`, `authored_at` DESC);
--> statement-breakpoint
CREATE TABLE `git_commit_issue` (
	`commit_id` text NOT NULL REFERENCES `git_commit`(`id`),
	`issue_id` text NOT NULL REFERENCES `issue`(`id`),
	PRIMARY KEY (`commit_id`, `issue_id`)
);
--> statement-breakpoint
CREATE INDEX `git_commit_issue_issue_idx` ON `git_commit_issue` (`issue_id`);
--> statement-breakpoint
CREATE TABLE `git_branch` (
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`name` text NOT NULL,
	`head_sha` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY (`project_id`, `name`)
);
--> statement-breakpoint
CREATE TABLE `git_pull_request` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`number` integer NOT NULL,
	`title` text NOT NULL,
	`state` text NOT NULL CHECK (`state` IN ('open','closed','merged')),
	`head_branch` text NOT NULL,
	`base_branch` text NOT NULL,
	`author` text NOT NULL,
	`url` text,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `git_pr_project_number_uq` ON `git_pull_request` (`project_id`, `number`);
--> statement-breakpoint
CREATE TABLE `git_action` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`kind` text NOT NULL CHECK (`kind` IN ('push','merge','tag','deploy')),
	`params_json` text NOT NULL,
	`approval_id` text NOT NULL UNIQUE REFERENCES `approval`(`id`),
	`status` text NOT NULL DEFAULT 'requested' CHECK (`status` IN ('requested','approved','rejected','running','succeeded','failed')),
	`result` text,
	`requested_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`finished_at` text
);
--> statement-breakpoint
CREATE INDEX `git_action_project_idx` ON `git_action` (`project_id`, `created_at` DESC);
--> statement-breakpoint
CREATE TABLE `system_flag` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `update_run` (
	`id` text PRIMARY KEY NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text NOT NULL,
	`from_version` text NOT NULL,
	`to_version` text NOT NULL,
	`image_digest` text NOT NULL,
	`status` text NOT NULL CHECK (`status` IN ('succeeded','refused','rolled_back','failed')),
	`reason` text,
	`steps_json` text NOT NULL DEFAULT '[]',
	`backup_file` text
);
