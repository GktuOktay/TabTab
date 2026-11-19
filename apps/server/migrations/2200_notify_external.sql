-- WP-13 ek: dış bildirim (e-posta, ntfy) teslim günlüğü. Aralık 2200-2299 bu özelliğe ayrılmıştır. Yalnız YENİ tablo.
-- Satır, bildirim yazımında (kanal tercihi açık ve kanal yapılandırılmışsa) `pending` olarak açılır; dağıtıcı gönderir.
-- `title`/`link` yalnız başlık ve bağlantıdır (ajan serbest metni ve sır taşımaz). `last_error` kısaltılmış, sırdan arındırılmıştır.
CREATE TABLE `notify_delivery` (
	`id` text PRIMARY KEY NOT NULL,
	`target` text NOT NULL CHECK (`target` IN ('email','ntfy')),
	`kind` text NOT NULL CHECK (`kind` IN ('notification','test')),
	`notification_id` text,
	`title` text NOT NULL CHECK (length(`title`) <= 200),
	`link` text NOT NULL CHECK (length(`link`) <= 500),
	`urgent` integer NOT NULL DEFAULT 0 CHECK (`urgent` IN (0,1)),
	`state` text NOT NULL CHECK (`state` IN ('pending','sent','failed')),
	`attempts` integer NOT NULL DEFAULT 0,
	`next_attempt_at` text NOT NULL,
	`last_error` text CHECK (`last_error` IS NULL OR length(`last_error`) <= 300),
	`batch_id` text,
	`created_at` text NOT NULL,
	`sent_at` text
);
--> statement-breakpoint
CREATE INDEX `notify_delivery_due_idx` ON `notify_delivery` (`state`, `target`, `next_attempt_at`);
--> statement-breakpoint
CREATE INDEX `notify_delivery_sent_idx` ON `notify_delivery` (`target`, `kind`, `sent_at`);
