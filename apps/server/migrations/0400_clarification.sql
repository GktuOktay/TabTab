-- spec-0005: netleştirme döngüsü. Soru durumu `question.status` CHECK'ine dokunulmaz (genişlet-daralt): netleştirme sürerken
-- durum `open` kalır, `clarification` = 1 olur; API `clarification_requested` olarak türetir. Cevap sırası (`seq`) cevaplarla
-- AYNI küresel sayaçtan gelir, böylece ajanın `get_answers_since` imleci tek akıştır.
ALTER TABLE `question` ADD COLUMN `clarification` integer NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE `question_clarification` (
	`seq` integer PRIMARY KEY NOT NULL,
	`question_id` text NOT NULL REFERENCES `question`(`id`),
	`comment_id` text NOT NULL REFERENCES `comment`(`id`),
	`at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `question_clarification_q_idx` ON `question_clarification` (`question_id`, `seq`);
