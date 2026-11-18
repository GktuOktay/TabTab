-- WP-13: sunucu tarafı bildirim tercihleri. Aralık 1400-1499 bu özelliğe ayrılmıştır. Yalnız YENİ tablo ve varsayılanlı ADD COLUMN.
-- `channel`: tercih kanalı (soru|onay|bildirim|sohbet|bahsedilme|ajan_raporu); NULL ise türden türetilir.
-- `badge`/`push`/`browser`: yazım anında tercihten çözülen teslim kararı (rozet sayacı, SSE itmesi, tarayıcı bildirimi).
ALTER TABLE `notification` ADD COLUMN `channel` text;
--> statement-breakpoint
ALTER TABLE `notification` ADD COLUMN `badge` integer NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE `notification` ADD COLUMN `push` integer NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE `notification` ADD COLUMN `browser` integer NOT NULL DEFAULT 1;
--> statement-breakpoint
-- Tek CEO: tek satır (`id` = 'ceo'). `prefs_json` sözleşme şemasıyla doğrulanır; eksik alan varsayılanla tamamlanır.
CREATE TABLE `notify_pref` (
	`id` text PRIMARY KEY NOT NULL CHECK (`id` = 'ceo'),
	`prefs_json` text NOT NULL CHECK (length(`prefs_json`) <= 16384),
	`updated_at` text NOT NULL
);
