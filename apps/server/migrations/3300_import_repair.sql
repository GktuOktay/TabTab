-- Aktarım onarımı (ADR-0009). Numara aralığı 3300-3399; yalnız ADD COLUMN / yeni tablo (genişlet-daralt).
-- İçe aktarılan spec: dış sistemde (BookStack) imzalı görünen kayıt TabTab'ta imzalı SAYILMAZ. `status` değişmez, `signature` satırı
-- yazılmaz (imza yalnız CEO oturumu/passkey eylemidir); yalnız bilgi amaçlı işaret: `external_status` ('signed' imzalandı,
-- 'signable' imzalanabilir idi), kaynak adı ve kaynak zamanı. İmza kapıları (TR-6) ve "İmza bekleyen" bu alanı hiç okumaz.
ALTER TABLE `spec` ADD COLUMN `external_status` text CHECK (`external_status` IN ('signed','signable'));
--> statement-breakpoint
ALTER TABLE `spec` ADD COLUMN `external_source` text;
--> statement-breakpoint
ALTER TABLE `spec` ADD COLUMN `external_at` text;
--> statement-breakpoint
-- Karar: kaynakta verilmiş karar `accepted` olarak gelir; kaynak sistem/zaman bilgi amaçlıdır. `original_title`: özgün başlık
-- ("Karar Kaydı" gibi) yerine gövdeden türetilmiş başlık kullanıldıysa özgün başlık burada kalır.
ALTER TABLE `decision` ADD COLUMN `decided_source` text;
--> statement-breakpoint
ALTER TABLE `decision` ADD COLUMN `decided_at` text;
--> statement-breakpoint
ALTER TABLE `decision` ADD COLUMN `original_title` text;
--> statement-breakpoint
-- Başka türe taşınan kaydın eski adresi: eski anahtar/kimlik yeni kayda yönlenir (örn. spec olarak aktarılmış inceleme → rapor).
CREATE TABLE `record_redirect` (
	`from_type` text NOT NULL,
	`from_id` text NOT NULL,
	`from_key` text NOT NULL,
	`to_type` text NOT NULL,
	`to_id` text NOT NULL,
	`to_key` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY (`from_type`, `from_id`)
);
--> statement-breakpoint
CREATE INDEX `record_redirect_to_idx` ON `record_redirect` (`to_type`, `to_id`);
