import { sqliteTable, text, uniqueIndex, index } from "drizzle-orm/sqlite-core"
import { SessionTable } from "@/session/session.sql"
import { Timestamps } from "@/storage/schema.sql"

export const InspectionQueueTable = sqliteTable(
  "inspection_queue",
  {
    id: text().primaryKey(),
    session_id: text()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    domain: text().notNull(),
    target_key: text().notNull(),
    target_label: text(),
    target_meta: text({ mode: "json" }).$type<Record<string, unknown>>(),
    status: text().notNull(), // "pending" | "examined"
    priority: text().notNull(), // "high" | "medium" | "low"
    evidence: text({ mode: "json" }).$type<Record<string, string[]>>(),
    examined_evidence: text({ mode: "json" }).$type<Record<string, string[]>>(),
    // Per-evidence-value lead detail (improvements ②③): { [evidence value]: { requestId?, detail? } }.
    // Parallel to `evidence`; never part of dedup/examined — purely enriches the dispatch prompt so the
    // specialist starts from the flagged request instead of re-discovering it.
    leads: text({ mode: "json" }).$type<Record<string, { requestId?: string; detail?: string }>>(),
    ...Timestamps,
  },
  (table) => [
    uniqueIndex("inspection_queue_target_idx").on(
      table.session_id,
      table.domain,
      table.target_key,
    ),
    index("inspection_queue_status_idx").on(
      table.session_id,
      table.domain,
      table.status,
    ),
  ],
)

// Per-skill coverage matrix (#94, skill-driven): one row per coverage UNIT — (session, skill, scope,
// target) where target is a host (scope=host) or an endpoint key_hash (scope=endpoint). This is BOTH
// the per-skill coverage report AND the dedup that makes dispatch incremental: a unit already here as
// tested/covered is not re-worked when the crawl grows.
export const SkillCoverageTable = sqliteTable(
  "skill_coverage",
  {
    id: text().primaryKey(),
    session_id: text()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    skill: text().notNull(),
    category: text().notNull(),
    scope: text().notNull(), // "host" | "endpoint"
    target: text().notNull(), // host (scope=host) or endpoint key_hash (scope=endpoint)
    status: text().notNull(), // "pending" | "tested" | "covered" | "not_applicable"
    outcome: text(), // short note / finding ref / "clean"
    tested_by: text(), // agent name
    ...Timestamps,
  },
  (table) => [
    uniqueIndex("skill_coverage_unit_idx").on(table.session_id, table.skill, table.scope, table.target),
    index("skill_coverage_session_idx").on(table.session_id),
    index("skill_coverage_status_idx").on(table.session_id, table.status),
  ],
)

// Target intelligence profile (#94, issue 3): one row per engagement — a proactive, LLM-built picture of
// WHAT this target is (domain, org, what the app does) and the business-logic the specialists should
// expect. Built once per engagement by the profiler pass from the captured traffic, stored here (not
// recomputed), and injected into every specialist's dispatch brief so each hunt is grounded in the app's
// purpose rather than only its endpoint shapes.
export const TargetProfileTable = sqliteTable(
  "target_profile",
  {
    id: text().primaryKey(),
    session_id: text()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    domain: text(), // primary host/domain the profile is about
    company: text(), // the organization behind it, as far as the traffic reveals
    app_type: text(), // e.g. "fund-management portal", "B2B SaaS admin", "e-commerce checkout"
    summary: text(), // one-paragraph plain-language account of what this application does
    functions: text({ mode: "json" }).$type<string[]>(), // primary user-facing functions (from menus/nav/flows)
    hypotheses: text({ mode: "json" }).$type<string[]>(), // business-logic abuse hypotheses to seed the hunt
    sensitive_areas: text({ mode: "json" }).$type<string[]>(), // money/PII/privileged areas worth focus
    confidence: text(), // "high" | "medium" | "low"
    built_by: text(), // profiler agent name
    ...Timestamps,
  },
  (table) => [uniqueIndex("target_profile_session_idx").on(table.session_id)],
)

// Skill-engagement ledger (#94, hypothesis code-force). One row per (engagement, agent, skill): what an
// agent actually DID with a skill it pulled — loaded it, tested with it, or judged it not-applicable (with
// a reason, e.g. pulled an IIS skill but the stack is nginx). This (a) code-forces that coverage for a
// skill is only recordable once that skill was really LOADED (not just "some skill searched"), and (b)
// gives the per-agent/per-category accounting: pulled vs applicable vs tested vs untested.
export const SkillUsageTable = sqliteTable(
  "skill_usage",
  {
    id: text().primaryKey(),
    session_id: text()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    agent: text().notNull(),
    skill: text().notNull(),
    category: text(), // the skill's category, as the index reports it
    status: text().notNull(), // "loaded" | "tested" | "not_applicable"
    reason: text(), // why not_applicable (the agent's judgement), or a short tested note
    ...Timestamps,
  },
  (table) => [
    uniqueIndex("skill_usage_unit_idx").on(table.session_id, table.agent, table.skill),
    index("skill_usage_session_idx").on(table.session_id),
  ],
)
