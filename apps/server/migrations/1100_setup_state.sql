-- İlk kurulum sihirbazı (setup): adım durumları. Yalnız YENİ tablo. Aralık 1100-1199 bu özelliğe ayrılmıştır.
CREATE TABLE `setup_state` (
	`step_id` text PRIMARY KEY NOT NULL CHECK (`step_id` IN ('ortam','passkey','yedek','proje','ajan','bildirim','aktarim','penpot','runner','bitti')),
	`status` text NOT NULL DEFAULT 'pending' CHECK (`status` IN ('pending','done','skipped')),
	`data_json` text NOT NULL DEFAULT '{}' CHECK (length(`data_json`) <= 4096),
	`updated_at` text NOT NULL,
	`completed_at` text
);
--> statement-breakpoint
-- Mevcut kurulum (passkey zaten kayıtlı): gerekli adımlar tamam sayılır, sihirbaz yolu kesmez; isteğe bağlılar "Kurulum %x"ten sürdürülür.
INSERT INTO `setup_state` (`step_id`, `status`, `data_json`, `updated_at`, `completed_at`)
SELECT s.`step_id`, 'done', '{"legacy":true}', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM (SELECT 'ortam' AS `step_id` UNION ALL SELECT 'passkey' UNION ALL SELECT 'yedek' UNION ALL SELECT 'proje') s
WHERE EXISTS (SELECT 1 FROM `webauthn_credential` WHERE `revoked_at` IS NULL);
