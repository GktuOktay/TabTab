-- WP-14 (F-111): onay politikaları. Aralık 1200-1299 bu özelliğe ayrılmıştır. Yalnız YENİ tablo + varsayılanlı sütun.
-- `scope` = '*' (genel) ya da proje id'si (geçersiz kılma). Satır yoksa kural varsayılanı (domain POLICY_DEFAULT) geçerlidir.
-- Alt sınır (floor) veritabanında DEĞİL domain'dedir; değerlendirme her zaman alt sınırı uygular.
CREATE TABLE `approval_policy` (
	`scope` text NOT NULL,
	`kind` text NOT NULL CHECK (`kind` IN ('git_push','git_merge','git_tag','deploy','spec_sign','external_message','money','permanent_delete','dependency_add','prod_config_change')),
	`mode` text NOT NULL CHECK (`mode` IN ('webauthn','session','auto')),
	`updated_at` text NOT NULL,
	`updated_by` text NOT NULL DEFAULT 'ceo',
	PRIMARY KEY (`scope`, `kind`)
);
--> statement-breakpoint
-- Onay açılırken geçerli kip kayda yazılır: karar yolu (passkey / oturum / otomatik) sonradan değişen politikadan etkilenmez.
ALTER TABLE `approval` ADD COLUMN `auth_mode` text NOT NULL DEFAULT 'webauthn' CHECK (`auth_mode` IN ('webauthn','session','auto'));
