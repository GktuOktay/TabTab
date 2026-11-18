-- WP-5: belge içi [[bağ]] bağlantıları (geri bağlantı paneli). Yalnız güncel sürümün bağları tutulur; her yeni sürüm satırları yeniler.
-- `target` normalleştirilmiş metindir (küçük harf, boşluk sıkıştırılmış); belge anahtarı ya da başlığı ile eşleşir (okuma anında çözülür).
-- Numara bandı 0600-0699.

CREATE TABLE `document_link` (
	`document_id` text NOT NULL REFERENCES `document`(`id`),
	`target` text NOT NULL CHECK (length(`target`) > 0),
	`label` text NOT NULL,
	PRIMARY KEY (`document_id`, `target`)
);
--> statement-breakpoint
CREATE INDEX `document_link_target_idx` ON `document_link` (`target`);
