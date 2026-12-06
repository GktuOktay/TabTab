-- spec-0011 (ADR-0010): ajan doğrudan proje açma kill switch'i. Numara aralığı 3500-3599.
-- `approval_policy.kind` CHECK listesi genişler (`agent_project_create`); SQLite CHECK değiştirmez, tablo yeniden kurulur.
-- Aynı PK (scope, kind), aynı `mode` CHECK ve `updated_by` varsayılanı; satırlar aynen taşınır. Koruma altındaki tablo değildir (migration-lint).
-- Tetikleyiciler koşucu tarafından düşürülüp triggers.sql ile yeniden kurulur; yabancı anahtar yok.
CREATE TABLE `approval_policy_new` (
	`scope` text NOT NULL,
	`kind` text NOT NULL CHECK (`kind` IN ('git_push','git_merge','git_tag','deploy','spec_sign','external_message','money','permanent_delete','dependency_add','prod_config_change','agent_project_create')),
	`mode` text NOT NULL CHECK (`mode` IN ('webauthn','session','auto')),
	`updated_at` text NOT NULL,
	`updated_by` text NOT NULL DEFAULT 'ceo',
	PRIMARY KEY (`scope`, `kind`)
);
--> statement-breakpoint
INSERT INTO `approval_policy_new` (`scope`, `kind`, `mode`, `updated_at`, `updated_by`) SELECT `scope`, `kind`, `mode`, `updated_at`, `updated_by` FROM `approval_policy`;
--> statement-breakpoint
DROP TABLE `approval_policy`;
--> statement-breakpoint
ALTER TABLE `approval_policy_new` RENAME TO `approval_policy`;
