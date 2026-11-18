-- WP-10 + WP-11: hızlı yakalama, proje isteği (ajan → onay), git CI sonucu ve PR geri bağı. Aralık 1900-1999 bu işe ayrılmıştır.
-- Yalnız YENİ tablolar ve boş değerli yeni sütunlar (genişlet-daralt).
ALTER TABLE `git_connection` ADD COLUMN `github_repo` text CHECK (`github_repo` IS NULL OR length(`github_repo`) BETWEEN 3 AND 140);
--> statement-breakpoint
ALTER TABLE `git_pull_request` ADD COLUMN `head_sha` text;
--> statement-breakpoint
CREATE TABLE `git_check_run` (
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`sha` text NOT NULL CHECK (length(`sha`) BETWEEN 7 AND 64),
	`name` text NOT NULL CHECK (length(`name`) BETWEEN 1 AND 200),
	`status` text NOT NULL CHECK (`status` IN ('queued','in_progress','completed')),
	`conclusion` text,
	`url` text,
	`updated_at` text NOT NULL,
	PRIMARY KEY (`project_id`, `sha`, `name`)
);
--> statement-breakpoint
CREATE TABLE `git_check_issue` (
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`sha` text NOT NULL,
	`issue_id` text NOT NULL REFERENCES `issue`(`id`),
	PRIMARY KEY (`project_id`, `sha`, `issue_id`)
);
--> statement-breakpoint
CREATE INDEX `git_check_issue_issue_idx` ON `git_check_issue` (`issue_id`);
--> statement-breakpoint
CREATE TABLE `project_request` (
	`id` text PRIMARY KEY NOT NULL,
	`approval_id` text NOT NULL UNIQUE REFERENCES `approval`(`id`),
	`params_json` text NOT NULL,
	`status` text NOT NULL DEFAULT 'requested' CHECK (`status` IN ('requested','rejected','created','failed')),
	`project_id` text REFERENCES `project`(`id`),
	`result` text,
	`requested_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `capture` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`kind` text NOT NULL CHECK (`kind` IN ('issue','expectation','note')),
	`record_type` text NOT NULL,
	`record_id` text NOT NULL,
	`record_key` text NOT NULL,
	`context_json` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `capture_project_idx` ON `capture` (`project_id`, `created_at` DESC);
