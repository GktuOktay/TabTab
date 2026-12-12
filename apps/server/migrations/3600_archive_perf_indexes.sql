-- spec-0018 (K-6): proje arşivleme ve ölçekte performans. Numara aralığı 3600-3699; 3600 ölçülmüş beş indeks (kanıt: docs/kanit/0018-yuk-testi.md §3).
-- Tablo değişikliği yok. Her indeks değişikliğinden sonra tüm uç noktalar yeniden ölçülmeli (kısmi olmayan benzer bir indeks iş listesini 4,5 ms'den 342 ms'ye çıkardı).
CREATE INDEX `question_option_question_idx` ON `question_option` (`question_id`, `position`);
--> statement-breakpoint
CREATE INDEX `decision_question_idx` ON `decision` (`question_id`);
--> statement-breakpoint
CREATE INDEX `p_issue_proj` ON `issue` (`project_id`, `status`, `due`, `archived_at`) WHERE `archived_at` IS NULL;
--> statement-breakpoint
CREATE INDEX `p_issue_status` ON `issue` (`status`, `updated_at` DESC, `id`, `due`) WHERE `archived_at` IS NULL;
--> statement-breakpoint
CREATE INDEX `p_q_open` ON `question` (`status`, `clarification`, `updated_at` DESC, `id`, `archived_at`, `project_id`);
