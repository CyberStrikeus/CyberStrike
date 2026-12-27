import { Log } from "@/util/log"
import { withTimeout } from "@/util/timeout"
import { Session } from "@/session"
import { SessionPrompt } from "@/session/prompt"
import { InspectionTranscript } from "./transcript"
import { SkillDispatch } from "./skill-dispatch"
import { SkillCoverage } from "./skill-coverage"
import { resolveSpecialistAgent, allSpecialistCategories } from "./web-router"

const log = Log.create({ service: "skill-inspection-runner" })

// Debounce the ingest-settle wake: crawling arrives in bursts, so wait this long after the last hit
// before planning a pass — one pass covers the batch (and the inventory is meaningful by then).
const DEBOUNCE_MS = Math.max(0, Number(process.env.CYBERSTRIKE_SKILL_DISPATCH_DEBOUNCE_MS) || 8000)
// Per-specialist ceiling — a category agent that hasn't finished in this long is cancelled; its units
// stay un-recorded in SkillCoverage and are re-dispatched next pass (the coverage guarantee holds).
const DISPATCH_TIMEOUT_MS = Math.max(0, Number(process.env.CYBERSTRIKE_SKILL_DISPATCH_TIMEOUT_MS) || 1_800_000)
// Skill-driven fans out ~13 category agents, each with its own tool-loop — far more concurrent LLM load
// than the signal dispatcher's per-endpoint model. It therefore gets its OWN conservative concurrency
// (default 3) instead of inheriting CYBERSTRIKE_INSPECTION_CONCURRENCY (often tuned to 8 for speed), so a
// pass doesn't burst past the provider's req/token-per-minute limit → rate_limit_error. Override with
// CYBERSTRIKE_SKILL_DISPATCH_CONCURRENCY (lower it further, e.g. 2, on a tight tier).
const CONCURRENCY = Math.max(1, Number(process.env.CYBERSTRIKE_SKILL_DISPATCH_CONCURRENCY) || 3)

type Model = Awaited<ReturnType<typeof SessionPrompt.lastModel>>

// Skill-driven dispatch runner (#94): the floor + active-hunt replacement for the signal-fed
// InspectionQueue → InspectionDispatcher. On ingest-settle it plans the coverage floor for the session
// (SkillDispatch.run) and spawns ONE specialist per category — each handed its mandatory checklist AND
// the universal hunt methodology. Per-unit state lives in SkillCoverage, so a re-run after more crawling
// only dispatches NEW units. escalation-hunter still runs last (via onDrain), unchanged.
export class SkillInspectionRunner {
  readonly sessionID: string
  private running = false
  private dirty = false
  private timer: ReturnType<typeof setTimeout> | undefined
  // Fired after a pass's specialists all finish — the seam web-bridge uses to kick triage + escalation,
  // exactly as the signal dispatcher's onDrain did.
  onDrain: () => void = () => {}

  constructor(sessionID: string) {
    this.sessionID = sessionID
  }

  get active(): boolean {
    return this.running
  }

  // Debounced wake: a burst of ingest coalesces into one scheduled pass.
  wake(): void {
    if (process.env.CYBERSTRIKE_INGEST_DRY_RUN === "true") return
    if (this.running) {
      this.dirty = true
      return
    }
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.run()
    }, DEBOUNCE_MS)
  }

  private async run(): Promise<void> {
    if (this.running) {
      this.dirty = true
      return
    }
    this.running = true
    try {
      do {
        this.dirty = false
        const model = await SessionPrompt.lastModel(this.sessionID)
        const r = await SkillDispatch.run({
          sessionID: this.sessionID,
          concurrency: CONCURRENCY,
          resolveAgent: resolveSpecialistAgent,
          categories: allSpecialistCategories,
          spawn: (job) => this.spawn(job, model),
        }).catch((e) => {
          log.warn("skill dispatch pass failed", { sessionID: this.sessionID, err: String(e) })
          return { dispatched: [] as string[], noAgent: [] as string[] }
        })
        log.info("skill dispatch pass", { sessionID: this.sessionID, dispatched: r.dispatched.length, noAgent: r.noAgent.join(",") })
      } while (this.dirty)
    } finally {
      this.running = false
      this.onDrain()
      if (this.dirty) this.wake()
    }
  }

  // Spawn one category specialist as a child session — inline-navigable in the root transcript, so the
  // root agent is aware of it (parity with the signal dispatcher's dispatch()).
  private async spawn(job: SkillDispatch.Job, model: Model): Promise<void> {
    const child = await Session.create({ parentID: this.sessionID, title: `Inspect ${job.category} (@${job.agent})` })
    await InspectionTranscript.recordDispatch({ sessionID: this.sessionID, childSessionID: child.id, agent: job.agent, label: job.category, model })
    const run = SessionPrompt.prompt({ sessionID: child.id, agent: job.agent, model, parts: [{ type: "text", text: job.prompt }] })
    run.catch(() => {})
    try {
      if (DISPATCH_TIMEOUT_MS <= 0) await run
      else
        await withTimeout(run, DISPATCH_TIMEOUT_MS, () => {
          log.warn("skill specialist timed out — cancelling child", { child: child.id, sessionID: this.sessionID })
          SessionPrompt.cancel(child.id)
        })
      void InspectionTranscript.completeDispatch(child.id, "examined")
      // Mark this category's dispatched units covered so planFor's incremental dedup (SkillCoverage.
      // doneKeys) skips them next pass — mirrors the signal dispatcher marking a queue item examined
      // once its specialist finished. Coarse by design (per-unit the agent tested or ruled out within
      // the pass); the agent's own record_coverage_note still feeds the richer per-class prompt memory.
      for (const u of job.units) SkillCoverage.record(this.sessionID, u, "tested", { by: job.agent })
      // Per-category sentinel carrying the inventory size at run time (outcome) as the re-hunt watermark:
      // a skill-less category records that it ran this session, and is re-dispatched only once the captured
      // traffic grows past this watermark (SkillDispatch re-hunt threshold), not every ingest-settle (#94).
      SkillCoverage.record(
        this.sessionID,
        { skill: SkillCoverage.RAN_SENTINEL, category: job.category, scope: "host", target: job.category, host: job.category },
        "tested",
        { by: job.agent, outcome: String(job.inventorySize) },
      )
    } catch (e) {
      void InspectionTranscript.completeDispatch(child.id, "failed")
      log.warn("skill specialist errored", { sessionID: this.sessionID, category: job.category, err: String(e) })
    }
  }

  // ── Registry + static trigger ──────────────────────────────────────────────────────────────────────
  private static runners = new Map<string, SkillInspectionRunner>()
  static register(r: SkillInspectionRunner): void {
    SkillInspectionRunner.runners.set(r.sessionID, r)
  }
  static unregister(sessionID: string): void {
    const r = SkillInspectionRunner.runners.get(sessionID)
    if (r?.timer) clearTimeout(r.timer)
    SkillInspectionRunner.runners.delete(sessionID)
  }
  // Wake the right session's runner on ingest-settle. No-op for sessions without skill dispatch running.
  static wake(sessionID: string): void {
    SkillInspectionRunner.runners.get(sessionID)?.wake()
  }
}
