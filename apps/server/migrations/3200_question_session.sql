-- Soru, sorulduğu konuşmayla aynı oturumda işlenir (spec-0007 §5). Numara aralığı 3200-3299; yalnız ADD COLUMN / yeni tablo (genişlet-daralt).
-- `parent_kind`/`parent_id`: sorunun ait olduğu iş kaydı (issue/spec/diagram). `origin_session_key`: üst kayıt yoksa, soruyu soran
-- runner çalışmasının oturum anahtarı (`kind:id`). İkisi de boşsa soru kendi anahtarıyla çalışır.
ALTER TABLE `question` ADD COLUMN `parent_kind` text CHECK (`parent_kind` IN ('issue','spec','diagram'));
--> statement-breakpoint
ALTER TABLE `question` ADD COLUMN `parent_id` text;
--> statement-breakpoint
ALTER TABLE `question` ADD COLUMN `origin_session_key` text;
--> statement-breakpoint
-- Ajanın şu an çalışan runner işi (`runStarted` yazar, bitişte `recordRun` siler); ajan soru açarken kaynak oturumu buradan bulunur.
CREATE TABLE `runner_active` (
	`agent_id` text PRIMARY KEY NOT NULL REFERENCES `agent`(`id`),
	`item_kind` text NOT NULL,
	`item_id` text NOT NULL,
	`started_at` text NOT NULL
);
