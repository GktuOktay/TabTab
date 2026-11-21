-- Taşıma paketi (spec-0008), numara aralığı 3100-3199. Korunan tablo `signature`: yalnız varsayılanlı ADD COLUMN (§14.1).
-- `imported = 1`: imza başka bir TabTab örneğinden paketle geldi; `imported_from` özgün imzacı/zaman/spec kimliği JSON'udur.
-- Kanıt (özgün spec kimliği dahil) `imported_from.specId` ile yeniden doğrulanır; gövde özeti (`body_hash`) aynen korunur.
ALTER TABLE `signature` ADD COLUMN `imported` integer NOT NULL DEFAULT 0 CHECK (`imported` IN (0,1));
--> statement-breakpoint
ALTER TABLE `signature` ADD COLUMN `imported_from` text;
