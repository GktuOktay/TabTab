-- B3 dosya deposu ve tam metin arama (spec-0003 §4). Bayt içeriği diskte (`<DATA_DIR>/files/<sha[0:2]>/<sha>`), meta burada.

CREATE TABLE `file` (
	`id` text PRIMARY KEY NOT NULL,
	`sha256` text NOT NULL CHECK (length(`sha256`) = 64),
	`name` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL CHECK (`size` > 0),
	`kind` text NOT NULL CHECK (`kind` IN ('logo','attachment')),
	`project_id` text REFERENCES `project`(`id`),
	`visibility` text NOT NULL DEFAULT 'internal' CHECK (`visibility` IN ('internal','customer')),
	`created_by` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `file_sha_idx` ON `file` (`sha256`);
--> statement-breakpoint
CREATE INDEX `file_project_idx` ON `file` (`project_id`, `created_at` DESC);
--> statement-breakpoint
ALTER TABLE `project` ADD COLUMN `logo_sha` text;
--> statement-breakpoint
CREATE VIRTUAL TABLE `search_fts` USING fts5(title, body, tokenize = 'unicode61 remove_diacritics 2');
--> statement-breakpoint
CREATE TABLE `search_doc` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`type` text NOT NULL,
	`record_id` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `search_doc_uq` ON `search_doc` (`type`, `record_id`);
--> statement-breakpoint
INSERT INTO `search_doc` (`type`, `record_id`) SELECT 'issue', `id` FROM `issue`;
--> statement-breakpoint
INSERT INTO `search_fts` (`rowid`, `title`, `body`) SELECT d.`id`, replace(replace(i.`title`, 'ı', 'i'), 'İ', 'I'), replace(replace(i.`body`, 'ı', 'i'), 'İ', 'I') FROM `search_doc` d JOIN `issue` i ON i.`id` = d.`record_id` WHERE d.`type` = 'issue';
--> statement-breakpoint
INSERT INTO `search_doc` (`type`, `record_id`) SELECT 'question', `id` FROM `question`;
--> statement-breakpoint
INSERT INTO `search_fts` (`rowid`, `title`, `body`) SELECT d.`id`, replace(replace(q.`title`, 'ı', 'i'), 'İ', 'I'), replace(replace(q.`body`, 'ı', 'i'), 'İ', 'I') FROM `search_doc` d JOIN `question` q ON q.`id` = d.`record_id` WHERE d.`type` = 'question';
--> statement-breakpoint
INSERT INTO `search_doc` (`type`, `record_id`) SELECT 'decision', `id` FROM `decision`;
--> statement-breakpoint
INSERT INTO `search_fts` (`rowid`, `title`, `body`) SELECT d.`id`, replace(replace(x.`title`, 'ı', 'i'), 'İ', 'I'), replace(replace(x.`context`, 'ı', 'i'), 'İ', 'I') FROM `search_doc` d JOIN `decision` x ON x.`id` = d.`record_id` WHERE d.`type` = 'decision';
--> statement-breakpoint
INSERT INTO `search_doc` (`type`, `record_id`) SELECT 'spec', `id` FROM `spec`;
--> statement-breakpoint
INSERT INTO `search_fts` (`rowid`, `title`, `body`) SELECT d.`id`, replace(replace(s.`title`, 'ı', 'i'), 'İ', 'I'), replace(replace(COALESCE(v.`body`, ''), 'ı', 'i'), 'İ', 'I') FROM `search_doc` d JOIN `spec` s ON s.`id` = d.`record_id` LEFT JOIN `spec_version` v ON v.`spec_id` = s.`id` AND v.`n` = s.`current_version` WHERE d.`type` = 'spec';
