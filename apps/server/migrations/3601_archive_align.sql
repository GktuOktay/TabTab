-- spec-0018 D-2: arşivli = `archived_at IS NOT NULL`. Uyumsuz satırlar hizalanır, uyumlulara dokunulmaz.
UPDATE `project` SET `archived_at` = `updated_at` WHERE `status` = 'archived' AND `archived_at` IS NULL;
--> statement-breakpoint
UPDATE `project` SET `archived_at` = NULL WHERE `status` <> 'archived' AND `archived_at` IS NOT NULL;
