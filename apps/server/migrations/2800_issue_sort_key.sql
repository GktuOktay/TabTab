-- Kanban elle sıralama (2800-2899 aralığı): kesirli dizin. Sütun içi sıra `sort_key` sözlük sırasıdır.
-- Mevcut işler `sequence`'e göre doldurulur; sonek `5` anahtarı hiçbir zaman `0` ile bitirmez (aralık her zaman açık).
ALTER TABLE `issue` ADD COLUMN `sort_key` text NOT NULL DEFAULT '';
--> statement-breakpoint
UPDATE `issue` SET `sort_key` = printf('%08d5', `sequence`) WHERE `sort_key` = '';
--> statement-breakpoint
CREATE INDEX `issue_sort_key_idx` ON `issue` (`project_id`, `state_id`, `sort_key`);
