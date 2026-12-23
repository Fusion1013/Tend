CREATE TABLE `ingredient` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`seq` integer NOT NULL,
	`name` text NOT NULL,
	`aliases_json` text NOT NULL,
	`category` text NOT NULL,
	`location` text NOT NULL,
	`stock` text,
	`staple` integer NOT NULL,
	`best_before` text,
	`restocked_at` integer
);
--> statement-breakpoint
CREATE INDEX `ingredient_seq` ON `ingredient` (`seq`);--> statement-breakpoint
CREATE TABLE `recipe` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`seq` integer NOT NULL,
	`title` text NOT NULL,
	`source_url` text,
	`servings` real NOT NULL,
	`prep_min` integer,
	`cook_min` integer,
	`tags_json` text NOT NULL,
	`ingredients_json` text NOT NULL,
	`steps_json` text NOT NULL,
	`notes` text NOT NULL,
	`rating` integer
);
--> statement-breakpoint
CREATE INDEX `recipe_seq` ON `recipe` (`seq`);--> statement-breakpoint
CREATE TABLE `shopping_item` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`seq` integer NOT NULL,
	`ingredient_id` text NOT NULL,
	`amounts_json` text NOT NULL,
	`checked_at` integer
);
--> statement-breakpoint
CREATE INDEX `shopping_item_seq` ON `shopping_item` (`seq`);