-- Per-skill coverage matrix (#94). One row per coverage unit (session, skill, scope, target).
-- Serves as the per-skill coverage report AND the dedup for incremental skill-driven dispatch.
CREATE TABLE `skill_coverage` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`skill` text NOT NULL,
	`category` text NOT NULL,
	`scope` text NOT NULL,
	`target` text NOT NULL,
	`status` text NOT NULL,
	`outcome` text,
	`tested_by` text,
	`time_created` integer NOT NULL,
	`time_updated` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `session`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `skill_coverage_unit_idx` ON `skill_coverage` (`session_id`,`skill`,`scope`,`target`);--> statement-breakpoint
CREATE INDEX `skill_coverage_session_idx` ON `skill_coverage` (`session_id`);--> statement-breakpoint
CREATE INDEX `skill_coverage_status_idx` ON `skill_coverage` (`session_id`,`status`);
