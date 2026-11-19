-- WP-18 kalanları: özet uçları (GROUP BY proje/faz) ve planlama liste sayfaları için indeksler. Aralık 2500-2599.
-- Yalnız indeks (genişlet-daralt; veri değişmez).
CREATE INDEX `issue_project_phase_idx` ON `issue` (`project_id`, `phase_id`) WHERE `archived_at` IS NULL;
--> statement-breakpoint
CREATE INDEX `risk_project_status_idx` ON `risk` (`project_id`, `status`);
--> statement-breakpoint
CREATE INDEX `risk_updated_idx` ON `risk` (`updated_at` DESC, `id`);
--> statement-breakpoint
CREATE INDEX `delivery_updated_idx` ON `delivery` (`updated_at` DESC, `id`);
--> statement-breakpoint
CREATE INDEX `delivery_project_phase_idx` ON `delivery` (`project_id`, `phase_id`);
--> statement-breakpoint
CREATE INDEX `requirement_updated_idx` ON `requirement` (`updated_at` DESC, `id`);
--> statement-breakpoint
CREATE INDEX `requirement_delivery_idx` ON `requirement` (`delivery_id`) WHERE `delivery_id` IS NOT NULL;
--> statement-breakpoint
CREATE INDEX `report_updated_idx` ON `report` (`updated_at` DESC, `id`);
--> statement-breakpoint
CREATE INDEX `report_project_phase_idx` ON `report` (`project_id`, `phase_id`);
