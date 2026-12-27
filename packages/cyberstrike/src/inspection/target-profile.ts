import { Database, eq } from "@/storage/db"
import { Identifier } from "@/id/id"
import { Session } from "@/session"
import { TargetProfileTable } from "./schema"

// Target intelligence profile (#94, issue 3). A proactive, once-per-engagement picture of WHAT the target
// is and the business-logic to expect — built by the profiler pass from the captured traffic, stored
// here, and injected into every specialist's dispatch brief. Engagement-keyed on the session root so a
// profile built in one pass is reused by every later dispatch instead of being recomputed.
export namespace TargetProfile {
  export interface Data {
    domain?: string
    company?: string
    appType?: string
    summary?: string
    functions?: string[]
    hypotheses?: string[]
    sensitiveAreas?: string[]
    confidence?: string
    builtBy?: string
  }

  // Upsert the engagement's profile (idempotent on session root). A later, richer pass overwrites.
  export function set(sessionID: string, data: Data): void {
    const root = Session.root(sessionID)
    Database.use((db) =>
      db
        .insert(TargetProfileTable)
        .values({
          id: Identifier.ascending("target_profile"),
          session_id: root,
          domain: data.domain,
          company: data.company,
          app_type: data.appType,
          summary: data.summary,
          functions: data.functions,
          hypotheses: data.hypotheses,
          sensitive_areas: data.sensitiveAreas,
          confidence: data.confidence,
          built_by: data.builtBy,
        })
        .onConflictDoUpdate({
          target: [TargetProfileTable.session_id],
          set: {
            domain: data.domain,
            company: data.company,
            app_type: data.appType,
            summary: data.summary,
            functions: data.functions,
            hypotheses: data.hypotheses,
            sensitive_areas: data.sensitiveAreas,
            confidence: data.confidence,
            built_by: data.builtBy,
            time_updated: Date.now(),
          },
        })
        .run(),
    )
  }

  export function get(sessionID: string): Data | undefined {
    const root = Session.root(sessionID)
    const row = Database.use((db) =>
      db.select().from(TargetProfileTable).where(eq(TargetProfileTable.session_id, root)).get(),
    )
    if (!row) return undefined
    return {
      domain: row.domain ?? undefined,
      company: row.company ?? undefined,
      appType: row.app_type ?? undefined,
      summary: row.summary ?? undefined,
      functions: row.functions ?? undefined,
      hypotheses: row.hypotheses ?? undefined,
      sensitiveAreas: row.sensitive_areas ?? undefined,
      confidence: row.confidence ?? undefined,
      builtBy: row.built_by ?? undefined,
    }
  }

  export function has(sessionID: string): boolean {
    return get(sessionID) !== undefined
  }

  // The profile rendered as the dispatch-brief section every specialist reads first. Empty string when no
  // profile exists yet (the first pass, before the profiler has run), so the brief degrades cleanly.
  export function brief(sessionID: string): string {
    return briefFrom(get(sessionID))
  }

  // Pure render (testable without a DB): Data → brief section, or "" when there is no profile.
  export function briefFrom(p: Data | undefined): string {
    if (!p) return ""
    const lines = ["## Target intelligence — what this application IS (ground every hypothesis in this):"]
    if (p.company) lines.push(`- Organization: ${p.company}`)
    if (p.appType) lines.push(`- Application type: ${p.appType}`)
    if (p.summary) lines.push(`- What it does: ${p.summary}`)
    if (p.functions?.length) lines.push(`- Primary functions: ${p.functions.join("; ")}`)
    if (p.sensitiveAreas?.length) lines.push(`- Sensitive areas (focus here): ${p.sensitiveAreas.join("; ")}`)
    if (p.hypotheses?.length) {
      lines.push("- Business-logic abuse hypotheses to test (seed your hunt with these, then go beyond):")
      lines.push(...p.hypotheses.map((h) => `    - ${h}`))
    }
    return lines.join("\n")
  }
}
