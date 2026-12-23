CREATE TABLE `api_token` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_used_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `api_token_token_hash_unique` ON `api_token` (`token_hash`);--> statement-breakpoint
CREATE TABLE `laundry_load` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`seq` integer NOT NULL,
	`type_id` text NOT NULL,
	`state` text NOT NULL,
	`started_at` integer,
	`wash_ends_at` integer,
	`dry_started_at` integer,
	`dry_ends_at` integer,
	`done_at` integer
);
--> statement-breakpoint
CREATE INDEX `laundry_load_seq` ON `laundry_load` (`seq`);--> statement-breakpoint
CREATE INDEX `laundry_load_state` ON `laundry_load` (`state`);--> statement-breakpoint
CREATE TABLE `laundry_type` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`seq` integer NOT NULL,
	`name` text NOT NULL,
	`wash_min` integer NOT NULL,
	`drying` text NOT NULL,
	`dry_min` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `laundry_type_seq` ON `laundry_type` (`seq`);--> statement-breakpoint
CREATE TABLE `reward` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`seq` integer NOT NULL,
	`title` text NOT NULL,
	`price` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `reward_seq` ON `reward` (`seq`);--> statement-breakpoint
ALTER TABLE `trackable` ADD `laundry_type_id` text;