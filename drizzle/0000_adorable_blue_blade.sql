CREATE TABLE `yards` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`owner` text,
	`metadata` text,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	CONSTRAINT "yards_status_check" CHECK("yards"."status" IN ('active', 'draft', 'archived'))
);
--> statement-breakpoint
CREATE INDEX `idx_yards_status_updated_at` ON `yards` (`status`,`updated_at`);