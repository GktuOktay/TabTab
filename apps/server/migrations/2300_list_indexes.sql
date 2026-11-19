-- WP-18: sunucu tarafı süzme/sıralama/sayfalama için indeksler. Aralık 2300-2399 bu işe ayrılmıştır.
-- Yalnız indeks (genişlet-daralt; veri değişmez).
CREATE INDEX `issue_updated_idx` ON `issue` (`updated_at` DESC, `id`);
--> statement-breakpoint
CREATE INDEX `issue_project_updated_idx` ON `issue` (`project_id`, `updated_at` DESC);
--> statement-breakpoint
CREATE INDEX `issue_assignee_idx` ON `issue` (`assignee`) WHERE `assignee` IS NOT NULL;
--> statement-breakpoint
CREATE INDEX `issue_due_idx` ON `issue` (`due`) WHERE `due` IS NOT NULL;
--> statement-breakpoint
CREATE INDEX `issue_label_label_idx` ON `issue_label` (`label_id`, `issue_id`);
--> statement-breakpoint
CREATE INDEX `issue_module_module_idx` ON `issue_module` (`module_id`, `issue_id`);
--> statement-breakpoint
CREATE INDEX `question_updated_idx` ON `question` (`updated_at` DESC, `id`);
--> statement-breakpoint
CREATE INDEX `question_project_updated_idx` ON `question` (`project_id`, `updated_at` DESC);
--> statement-breakpoint
CREATE INDEX `decision_updated_idx` ON `decision` (`updated_at` DESC, `id`);
--> statement-breakpoint
CREATE INDEX `spec_updated_idx` ON `spec` (`updated_at` DESC, `id`);
--> statement-breakpoint
CREATE INDEX `approval_updated_idx` ON `approval` (`updated_at` DESC, `id`);
--> statement-breakpoint
CREATE INDEX `expectation_updated_idx` ON `expectation` (`updated_at` DESC, `id`);
