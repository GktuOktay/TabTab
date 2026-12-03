-- agency-bridge-deps (REQ-12, REQ-13): kapı sonucunun rapor özeti. Numara aralığı 3400-3499; yalnız ADD COLUMN (genişlet-daralt).
-- SHA-256 hex (64, küçük harf); eski sonuçlar ve agency-gate dışı kimlikler için NULL. Önceki imaj sütunu yok sayar.
ALTER TABLE `gate_result` ADD COLUMN `report_sha256` text;
