-- WP-15: sunucuda kayıtlı görünümler (yalnız CEO). Aralık 2100-2199 bu özelliğe ayrılmıştır. Yalnız YENİ tablo.
-- `list`: görünümün ait olduğu liste (isler|sorular|kararlar|isterler|teslimler|riskler); `query`: süzgeç/sıralama/gruplama query string'i.
CREATE TABLE `saved_view` (
	`id` text PRIMARY KEY NOT NULL,
	`list` text NOT NULL CHECK (`list` IN ('isler','sorular','kararlar','isterler','teslimler','riskler')),
	`label` text NOT NULL CHECK (length(`label`) BETWEEN 1 AND 60),
	`query` text NOT NULL CHECK (length(`query`) <= 2000),
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `saved_view_list_idx` ON `saved_view` (`list`, `created_at`);
