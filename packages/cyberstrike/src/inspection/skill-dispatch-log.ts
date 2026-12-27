// Skill-driven dispatch diagnostic log (#94) — a per-session, append-only trail of the RUNNER's
// orchestration decisions, which the DB (message/part/skill_coverage) does not record: what each pass
// planned (categories × outstanding floor units), what it dispatched, which units each agent recorded as
// covered, which were capped, and when the pass drained. Mirrors the HackBrowser diag-log pattern so a
// session's skill-driven behaviour can be read back from one file without re-deriving it from the parts.
// Diagnostics must never break the flow they observe — every write is best-effort.
import path from "path"
import fs from "fs"
import { Global } from "../global"
import { Log } from "../util/log"

const log = Log.create({ service: "skill-dispatch-log" })

export namespace SkillDispatchLog {
  const DIR = path.join(Global.Path.log, "skill-dispatch")
  const announced = new Set<string>()

  export function file(sessionID: string): string {
    return path.join(DIR, `${sessionID}.jsonl`)
  }

  export function record(sessionID: string, event: string, data?: Record<string, unknown>): void {
    const entry = { t: Date.now(), event, ...(data ?? {}) }
    log.info(event, { sessionID, ...(data ?? {}) }) // also live in `bun run dev`
    try {
      fs.mkdirSync(DIR, { recursive: true })
      fs.appendFileSync(file(sessionID), JSON.stringify(entry) + "\n")
      if (!announced.has(sessionID)) {
        announced.add(sessionID)
        log.info("skill-dispatch log file", { sessionID, file: file(sessionID) })
      }
    } catch (e) {
      log.debug("skill-dispatch log append failed", { err: String(e) })
    }
  }
}
