-- Skill-engagement ledger (#94). One row per (engagement, agent, skill): loaded | tested | not_applicable
-- (+reason). Code-forces that coverage for a skill is only recordable once the skill was really loaded,
-- and backs the per-agent/per-category accounting (pulled vs applicable vs tested vs untested).
CREATE TABLE `skill_usage` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`agent` text NOT NULL,
	`skill` text NOT NULL,
	`category` text,
	`status` text NOT NULL,
	`reason` text,
	`time_created` integer NOT NULL,
	`time_updated` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `session`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `skill_usage_unit_idx` ON `skill_usage` (`session_id`,`agent`,`skill`);--> statement-breakpoint
CREATE INDEX `skill_usage_session_idx` ON `skill_usage` (`session_id`);
