CREATE TABLE `plant` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`seq` integer NOT NULL,
	`name` text NOT NULL,
	`species_id` text,
	`room_id` text,
	`pot_type` text NOT NULL,
	`notes` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `plant_seq` ON `plant` (`seq`);--> statement-breakpoint
ALTER TABLE `action_token` ADD `trackable_ids_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `action_token` ADD `created_at` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `trackable` ADD `plant_id` text;--> statement-breakpoint
ALTER TABLE `trackable` ADD `first_due_at` integer;--> statement-breakpoint
ALTER TABLE `trackable` ADD `active_months_json` text;--> statement-breakpoint
ALTER TABLE `trackable` ADD `dates_json` text;--> statement-breakpoint
ALTER TABLE `trackable` ADD `color` text;--> statement-breakpoint
ALTER TABLE `trackable` ADD `notes` text DEFAULT '' NOT NULL;