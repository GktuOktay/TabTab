CREATE TABLE `diagram_pin_message` (
	`id` text PRIMARY KEY NOT NULL,
	`pin_id` text NOT NULL REFERENCES `diagram_pin`(`id`),
	`by` text NOT NULL,
	`role` text NOT NULL CHECK (`role` IN ('ceo','agent')),
	`text` text NOT NULL CHECK (length(trim(`text`)) > 0),
	`at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `diagram_pin_message_pin_idx` ON `diagram_pin_message` (`pin_id`, `at`);
--> statement-breakpoint
CREATE TABLE `diagram_mark` (
	`id` text PRIMARY KEY NOT NULL,
	`diagram_id` text NOT NULL REFERENCES `diagram`(`id`),
	`node_ids` text NOT NULL,
	`text` text NOT NULL CHECK (length(trim(`text`)) > 0),
	`by` text NOT NULL,
	`at` text NOT NULL,
	`base_version` integer NOT NULL,
	`issue_id` text NOT NULL REFERENCES `issue`(`id`)
);
--> statement-breakpoint
CREATE INDEX `diagram_mark_diagram_idx` ON `diagram_mark` (`diagram_id`, `at`);
