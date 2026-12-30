-- spec-0042 REQ-1, REQ-5: ajan başına soru kuralı kipi ve sorunun geri dönüş maliyeti.
ALTER TABLE `agent` ADD `question_rules` text DEFAULT 'warn' NOT NULL CHECK (`question_rules` IN ('warn','reject'));
--> statement-breakpoint
ALTER TABLE `question` ADD `rollback_cost` text;
