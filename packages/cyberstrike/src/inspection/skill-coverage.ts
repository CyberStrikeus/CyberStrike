import { Database, eq, and, inArray } from "@/storage/db"
import { Identifier } from "@/id/id"
import { SkillCoverageTable } from "./schema"
import { SkillFloor } from "./skill-floor"

// Per-skill coverage matrix (#94). Tracks the status of each coverage UNIT (skill × endpoint|host) and
// derives the OUTSTANDING worklist = the floor minus already-worked units. This is both the per-skill
// coverage report AND the dedup that makes skill-driven dispatch incremental (new crawl endpoints add
// only new units; nothing is re-worked).
export namespace SkillCoverage {
  export type Status = "pending" | "tested" | "covered" | "not_applicable"
  // A unit counts as "worked" (not outstanding) once it reaches any terminal state.
  const DONE: Status[] = ["tested", "covered", "not_applicable"]

  export function key(u: { skill: string; scope: string; target: string }): string {
    return `${u.skill}\u0000${u.scope}\u0000${u.target}`
  }

  // Pure (testable): floor units whose key is NOT in `done`. Order-stable (keeps floor order).
  export function outstanding(floor: SkillFloor.Unit[], done: Set<string>): SkillFloor.Unit[] {
    return floor.filter((u) => !done.has(key(u)))
  }

  // Upsert a unit's status (idempotent on the (session, skill, scope, target) unique key).
  export function record(
    sessionID: string,
    unit: SkillFloor.Unit,
    status: Status,
    opts: { outcome?: string; by?: string } = {},
  ): void {
    Database.use((db) =>
      db
        .insert(SkillCoverageTable)
        .values({
          id: Identifier.ascending("skill_coverage"),
          session_id: sessionID,
          skill: unit.skill,
          category: unit.category,
          scope: unit.scope,
          target: unit.target,
          status,
          outcome: opts.outcome,
          tested_by: opts.by,
        })
        .onConflictDoUpdate({
          target: [
            SkillCoverageTable.session_id,
            SkillCoverageTable.skill,
            SkillCoverageTable.scope,
            SkillCoverageTable.target,
          ],
          set: { status, outcome: opts.outcome, tested_by: opts.by, time_updated: Date.now() },
        })
        .run(),
    )
  }

  // Keys of units already worked (terminal state) for this session.
  export function doneKeys(sessionID: string): Set<string> {
    const rows = Database.use((db) =>
      db
        .select({
          skill: SkillCoverageTable.skill,
          scope: SkillCoverageTable.scope,
          target: SkillCoverageTable.target,
        })
        .from(SkillCoverageTable)
        .where(and(eq(SkillCoverageTable.session_id, sessionID), inArray(SkillCoverageTable.status, DONE)))
        .all(),
    )
    return new Set(rows.map((r) => key(r)))
  }

  // The incremental worklist: floor units not yet worked for this session.
  export function outstandingFor(sessionID: string, floor: SkillFloor.Unit[]): SkillFloor.Unit[] {
    return outstanding(floor, doneKeys(sessionID))
  }

  // Categories that have already had a specialist pass this session (#94) — any DONE row for the category,
  // including the per-category sentinel the runner writes so a skill-less category still records that it ran.
  export function ranCategories(sessionID: string): Set<string> {
    const rows = Database.use((db) =>
      db
        .selectDistinct({ category: SkillCoverageTable.category })
        .from(SkillCoverageTable)
        .where(and(eq(SkillCoverageTable.session_id, sessionID), inArray(SkillCoverageTable.status, DONE)))
        .all(),
    )
    return new Set(rows.map((r) => r.category))
  }

  // The sentinel the runner writes per category pass is skill "__ran__", carrying the inventory size at
  // run time in `outcome`. This returns category → that watermark, so the runner can RE-dispatch a
  // category's active-hunt once the captured traffic has grown past it (incremental re-hunt that settles
  // when the crawl stops) instead of a hard one-shot (#94).
  export const RAN_SENTINEL = "__ran__"
  export function categoryWatermarks(sessionID: string): Map<string, number> {
    const rows = Database.use((db) =>
      db
        .select({ category: SkillCoverageTable.category, outcome: SkillCoverageTable.outcome })
        .from(SkillCoverageTable)
        .where(and(eq(SkillCoverageTable.session_id, sessionID), eq(SkillCoverageTable.skill, RAN_SENTINEL)))
        .all(),
    )
    const out = new Map<string, number>()
    for (const r of rows) out.set(r.category, Number(r.outcome) || 0)
    return out
  }

  // Full per-skill coverage report for a session.
  export function all(sessionID: string) {
    return Database.use((db) =>
      db.select().from(SkillCoverageTable).where(eq(SkillCoverageTable.session_id, sessionID)).all(),
    )
  }
}
