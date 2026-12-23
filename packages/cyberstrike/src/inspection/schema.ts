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
