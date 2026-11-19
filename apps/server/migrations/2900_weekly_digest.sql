-- Haftalık CEO özeti. Aralık 2900-2999 bu özelliğe ayrılmıştır. Yalnız varsayılanlı/NULL'lanabilir ADD COLUMN ve yeni indeksler.
-- `kind`: `rapor` (ajan/CEO raporu) | `haftalik_ozet` (sunucunun ürettiği özet; dahili).
-- `period_key`: ISO hafta anahtarı (`2026-W47`); yalnız özet kaydında dolu. Hafta başına tek özet (kısmi tekil indeks).
-- `data_json`: özetin yapısal verisi (sözleşme `WeeklyDigestData`); gövde (`body`) aynı verinin markdown dökümüdür.
ALTER TABLE `report` ADD COLUMN `kind` text NOT NULL DEFAULT 'rapor' CHECK (`kind` IN ('rapor','haftalik_ozet'));
--> statement-breakpoint
ALTER TABLE `report` ADD COLUMN `period_key` text;
--> statement-breakpoint
ALTER TABLE `report` ADD COLUMN `data_json` text;
--> statement-breakpoint
CREATE UNIQUE INDEX `report_digest_period_uq` ON `report` (`period_key`) WHERE `kind` = 'haftalik_ozet' AND `period_key` IS NOT NULL;
--> statement-breakpoint
CREATE INDEX `report_kind_idx` ON `report` (`kind`, `updated_at` DESC);
