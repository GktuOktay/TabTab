-- T-9: müşteri görünümü anahtarı oturumda (§8.2 PUT /me/customer-view) ve kurtarma sonrası "passkey'leri gözden geçir"
-- işareti (§20.4). Yalnız varsayılanlı/NULL'lanabilir ADD COLUMN (§14.1).
ALTER TABLE `session` ADD COLUMN `customer_view` integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE `ceo_user` ADD COLUMN `recovery_review_at` text;
