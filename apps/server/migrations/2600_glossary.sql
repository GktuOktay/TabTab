-- WP-19 (F-85): proje sözlüğü. Aralık 2600-2699 bu özelliğe ayrılmıştır. Yalnız YENİ tablo.
-- `term_key`: terimin küçük harfli (tr) hali; proje içinde tekil. Takma adlar ve bağlantılar JSON dizisidir (sunucuda doğrulanır).
CREATE TABLE `glossary_term` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL REFERENCES `project`(`id`),
	`term` text NOT NULL CHECK (length(trim(`term`)) BETWEEN 1 AND 80),
	`term_key` text NOT NULL,
	`definition` text NOT NULL CHECK (length(trim(`definition`)) BETWEEN 1 AND 1000),
	`aliases_json` text NOT NULL DEFAULT '[]',
	`links_json` text NOT NULL DEFAULT '[]',
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `glossary_term_key_uq` ON `glossary_term` (`project_id`, `term_key`);
