-- ADR-0008: parola girişi + süper admin. Tek kullanıcılı sistemde `ceo_user` (id='ceo') süper admindir.
-- `password_hash`: `scrypt$N$r$p$salt$hash` (kullanıcıya özgü tuz); boşsa henüz admin oluşturulmamıştır.
ALTER TABLE `ceo_user` ADD COLUMN `username` text;
--> statement-breakpoint
ALTER TABLE `ceo_user` ADD COLUMN `password_hash` text;
--> statement-breakpoint
ALTER TABLE `ceo_user` ADD COLUMN `password_changed_at` text;
--> statement-breakpoint
ALTER TABLE `ceo_user` ADD COLUMN `failed_logins` integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE `ceo_user` ADD COLUMN `locked_until` text;
--> statement-breakpoint
ALTER TABLE `ceo_user` ADD COLUMN `last_failed_at` text;
--> statement-breakpoint
-- Parola sıfırlama kodu (host CLI `reset-password`): 128 bit, 10 dk, tek kullanım; yalnız özet saklanır.
CREATE TABLE `password_reset_code` (
	`code_hash` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`used_at` text
);
--> statement-breakpoint
-- İmza kanıt türü (korunan tablo: yalnız varsayılanlı ADD COLUMN). `session` imzada WebAuthn alanları yer tutucudur
-- (credential_id = 'session' sentinel satırı, `sig` = oturum özeti); `method` sütunu `passkey|demo` kalır, API yöntemi
-- `proof_kind = 'session'` ise `session` olarak türetilir.
ALTER TABLE `signature` ADD COLUMN `proof_kind` text NOT NULL DEFAULT 'webauthn' CHECK (`proof_kind` IN ('webauthn','session'));
--> statement-breakpoint
-- Kurulum sihirbazı adımı `passkey` -> `admin` (CHECK listesi değişir: tablo yeniden kurulur; `setup_state` korunan tablo değildir).
-- Eski `passkey` satırı taşınmaz: parolalı süper admin yoksa `admin` adımı beklemede kalır (yükseltmede sihirbaz admin ister).
CREATE TABLE `setup_state_v2` (
	`step_id` text PRIMARY KEY NOT NULL CHECK (`step_id` IN ('admin','ortam','yedek','proje','ajan','bildirim','aktarim','penpot','runner','bitti')),
	`status` text NOT NULL DEFAULT 'pending' CHECK (`status` IN ('pending','done','skipped')),
	`data_json` text NOT NULL DEFAULT '{}' CHECK (length(`data_json`) <= 4096),
	`updated_at` text NOT NULL,
	`completed_at` text
);
--> statement-breakpoint
INSERT INTO `setup_state_v2` (`step_id`, `status`, `data_json`, `updated_at`, `completed_at`) SELECT `step_id`, `status`, `data_json`, `updated_at`, `completed_at` FROM `setup_state` WHERE `step_id` <> 'passkey';
--> statement-breakpoint
DROP TABLE `setup_state`;
--> statement-breakpoint
ALTER TABLE `setup_state_v2` RENAME TO `setup_state`;
