-- Kanban tamamlayıcıları (3000-3099 aralığı): sütun başına WIP sınırı sunucuda (`issue_state.wip_limit`, NULL = sınırsız) ve
-- CEO'nun arayüz tercihleri (şimdilik yalnız İşler'de son seçilen görünüm). Yalnız NULL'lanabilir ADD COLUMN ve YENİ tablo.
ALTER TABLE `issue_state` ADD COLUMN `wip_limit` integer;
--> statement-breakpoint
CREATE TABLE `ui_pref` (
	`key` text PRIMARY KEY NOT NULL CHECK (`key` IN ('issues_view')),
	`value` text NOT NULL CHECK (length(`value`) <= 4000),
	`updated_at` text NOT NULL
);
