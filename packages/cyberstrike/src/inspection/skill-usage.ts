import { Database, eq, and } from "@/storage/db"
import { Identifier } from "@/id/id"
import { Session } from "@/session"
import { SkillUsageTable } from "./schema"

// Skill-engagement ledger (#94). One row per (engagement root, agent, skill) tracking what the agent
// actually did with a skill it pulled: loaded it, tested with it, or judged it not-applicable (+reason).
// Backs two things: the code-force that coverage for a skill is only recordable once the skill was really
// LOADED (wasLoaded), and the per-agent/per-category accounting (report): pulled vs tested vs n/a vs untested.
export namespace SkillUsage {
  export type Status = "loaded" | "tested" | "not_applicable"

  // Record that an agent LOADED a skill. Never downgrades a later verdict — a re-load of an
  // already-tested/not-applicable skill keeps that status, only refreshing category/time.
  export function loaded(sessionID: string, agent: string, skill: string, category?: string): void {
    const root = Session.root(sessionID)
    Database.use((db) =>
      db
        .insert(SkillUsageTable)
        .values({ id: Identifier.ascending("skill_usage"), session_id: root, agent, skill, category, status: "loaded" })
        .onConflictDoUpdate({
          target: [SkillUsageTable.session_id, SkillUsageTable.agent, SkillUsageTable.skill],
          set: { category, time_updated: Date.now() },
        })
        .run(),
    )
  }

  // Record a verdict for a skill (tested | not_applicable). Promotes a loaded row; creates one if missing.
  export function mark(
    sessionID: string,
    agent: string,
    skill: string,
    status: Exclude<Status, "loaded">,
    opts: { reason?: string; category?: string } = {},
  ): void {
    const root = Session.root(sessionID)
    Database.use((db) =>
      db
        .insert(SkillUsageTable)
        .values({ id: Identifier.ascending("skill_usage"), session_id: root, agent, skill, category: opts.category, status, reason: opts.reason })
        .onConflictDoUpdate({
          target: [SkillUsageTable.session_id, SkillUsageTable.agent, SkillUsageTable.skill],
          set: { status, reason: opts.reason, category: opts.category, time_updated: Date.now() },
        })
        .run(),
    )
  }

  // Did this agent pull (load) this skill in the engagement? The code-force for record_coverage_note:
  // a row exists at any status (loaded/tested/not_applicable) only once the skill was really loaded.
  export function wasLoaded(sessionID: string, agent: string, skill: string): boolean {
    const root = Session.root(sessionID)
    return (
      Database.use((db) =>
        db
          .select({ id: SkillUsageTable.id })
          .from(SkillUsageTable)
          .where(and(eq(SkillUsageTable.session_id, root), eq(SkillUsageTable.agent, agent), eq(SkillUsageTable.skill, skill)))
          .get(),
      ) !== undefined
    )
  }

  export interface Row {
    agent: string
    skill: string
    category?: string
    status: Status
    reason?: string
  }

  export function rows(sessionID: string): Row[] {
    const root = Session.root(sessionID)
    return Database.use((db) =>
      db
        .select()
        .from(SkillUsageTable)
        .where(eq(SkillUsageTable.session_id, root))
        .all(),
    ).map((r) => ({ agent: r.agent, skill: r.skill, category: r.category ?? undefined, status: r.status as Status, reason: r.reason ?? undefined }))
  }

  export interface Tally {
    agent: string
    category: string
    pulled: number // distinct skills loaded (any status)
    tested: number
    notApplicable: number
    untested: number // loaded but neither tested nor judged n/a
  }

  // Per-(agent, category) accounting: of the skills an agent pulled, how many it tested, ruled out, or
  // left untouched. This is the "100 pulled → 70 applicable → 60 tested" picture the report surfaces.
  export function report(sessionID: string): Tally[] {
    return tally(rows(sessionID))
  }

  // Pure aggregation (testable without a DB): ledger rows → per-(agent, category) tallies.
  export function tally(rs: Row[]): Tally[] {
    const by = new Map<string, Tally>()
    for (const r of rs) {
      const cat = r.category ?? "(uncategorized)"
      const k = `${r.agent}\u0000${cat}`
      const t = by.get(k) ?? { agent: r.agent, category: cat, pulled: 0, tested: 0, notApplicable: 0, untested: 0 }
      t.pulled++
      if (r.status === "tested") t.tested++
      else if (r.status === "not_applicable") t.notApplicable++
      else t.untested++
      by.set(k, t)
    }
    return [...by.values()].sort((a, b) => a.agent.localeCompare(b.agent) || a.category.localeCompare(b.category))
  }
}
