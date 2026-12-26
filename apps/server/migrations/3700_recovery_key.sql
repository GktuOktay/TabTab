-- spec-0025: süresiz kurtarma anahtarı. Yalnız özeti ve verildiği an saklanır; mevcut hesapta ikisi de boştur.
ALTER TABLE `ceo_user` ADD `recovery_key_hash` text;
--> statement-breakpoint
ALTER TABLE `ceo_user` ADD `recovery_key_created_at` text;
