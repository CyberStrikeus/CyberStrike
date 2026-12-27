-- Target intelligence profile (#94, issue 3). One row per engagement: a proactive, LLM-built picture of
-- what the target is (domain, org, what the app does) and the business-logic the specialists should
-- expect. Built once per engagement, stored here (not recomputed), injected into every dispatch brief.
CREATE TABLE `target_profile` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`domain` text,
	`company` text,
	`app_type` text,
	`summary` text,
	`functions` text,
	`hypotheses` text,
	`sensitive_areas` text,
	`confidence` text,
	`built_by` text,
	`time_created` integer NOT NULL,
	`time_updated` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `session`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `target_profile_session_idx` ON `target_profile` (`session_id`);
