-- WP-12 (F-61..F-63): zengin soru türleri, soru turu, taslak, "cevabınla değiştirdim". `question.status` CHECK'ine ve korunan
-- `question_answer` tablosuna dokunulmaz (genişlet-daralt): tür ve sınırlar yeni sütunlarda, tipli cevap ve taslak yeni tablolarda.
-- Tipli cevapta `question_answer` satırı yine yazılır (sıra `seq`, "bir kez" kuralı); değer `question_typed_answer`da, insan okur özeti `custom`da.
ALTER TABLE `question` ADD COLUMN `kind` text NOT NULL DEFAULT 'single';
--> statement-breakpoint
ALTER TABLE `question` ADD COLUMN `spec_json` text;
--> statement-breakpoint
ALTER TABLE `question` ADD COLUMN `recommended_json` text;
--> statement-breakpoint
ALTER TABLE `question` ADD COLUMN `round_id` text;
--> statement-breakpoint
ALTER TABLE `question_option` ADD COLUMN `diagram_id` text;
--> statement-breakpoint
ALTER TABLE `question_option` ADD COLUMN `diagram_nodes` text;
--> statement-breakpoint
CREATE INDEX `question_round_idx` ON `question` (`project_id`, `round_id`) WHERE `round_id` IS NOT NULL;
--> statement-breakpoint
CREATE TABLE `question_round` (
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`round_id` text NOT NULL,
	`title` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY (`project_id`, `round_id`)
);
--> statement-breakpoint
CREATE TABLE `question_typed_answer` (
	`question_id` text PRIMARY KEY NOT NULL REFERENCES `question`(`id`),
	`value_json` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `question_draft` (
	`question_id` text PRIMARY KEY NOT NULL REFERENCES `question`(`id`),
	`value_json` text,
	`comment` text NOT NULL DEFAULT '',
	`at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `question_change` (
	`id` text PRIMARY KEY NOT NULL,
	`question_id` text NOT NULL REFERENCES `question`(`id`),
	`by` text NOT NULL,
	`summary` text NOT NULL,
	`changes_json` text NOT NULL,
	`at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `question_change_q_idx` ON `question_change` (`question_id`, `at`);
