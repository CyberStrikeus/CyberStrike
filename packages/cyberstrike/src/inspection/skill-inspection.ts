import { Log } from "@/util/log"
import { withTimeout } from "@/util/timeout"
import { Session } from "@/session"
import { SessionPrompt } from "@/session/prompt"
import { InspectionTranscript } from "./transcript"
import { SkillDispatch } from "./skill-dispatch"
import { SkillCoverage } from "./skill-coverage"
import { SkillInventory } from "./skill-inventory"
import { TargetProfile } from "./target-profile"
import { SkillDispatchLog } from "./skill-dispatch-log"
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
// Floor-completeness cap (#13): a floor unit the agent never records coverage for re-dispatches each pass;
// after this many it is given up (not_applicable) so a persistently-skipped unit can't re-dispatch forever.
const MAX_UNIT_ATTEMPTS = Math.max(1, Number(process.env.CYBERSTRIKE_SKILL_UNIT_ATTEMPTS) || 3)
// Target-profiling pass ceiling (#94 issue 3): the one-time intelligence agent is cancelled past this.
const PROFILE_TIMEOUT_MS = Math.max(0, Number(process.env.CYBERSTRIKE_SKILL_PROFILE_TIMEOUT_MS) || 600_000)

// The one-time target-profiling brief. A recon/intelligence pass (NOT vuln testing) that reads the
// captured traffic and records WHAT the application is, so every later specialist hunts grounded in the
// app's purpose and business-logic rather than only its endpoint shapes (#94 issue 3).
const PROFILER_PROMPT = [
  "You are performing a one-time TARGET PROFILING pass for this engagement — reconnaissance and",
  "intelligence, NOT vulnerability testing. Your job is to understand WHAT this application is so every",
  "specialist that runs after you hunts with real context instead of guessing from endpoint shapes.",
  "",
  "Review the captured traffic to build that picture:",
  "- `vortex_query` the corpus — requests/responses, page titles, navigation/menu/sidebar labels, forms,",
  "  parameters, the host/domain, any branding or organization names, error text.",
  "- `web_get_session_context` for the stack, roles, and auth shape.",
  "",
  "From the evidence, work out: what kind of application this is, the organization behind it, what it does",
  "and who uses it, its primary user-facing functions, which business-logic flows an attacker would abuse,",
  "and which areas handle money / PII / privileged actions.",
  "",
  "Then call `set_target_profile` EXACTLY ONCE with what you found. Base every field on evidence in the",
  "traffic — omit a field rather than guess. Do NOT test for vulnerabilities and do NOT record coverage;",
  "this is the intelligence pass the whole engagement builds on.",
].join("\n")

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
  // Per-unit dispatch attempts (#13 floor completeness). A floor unit the agent did NOT record coverage
  // for stays outstanding and re-dispatches; this caps that so a unit the agent persistently skips is
  // eventually given up (marked not_applicable) instead of re-dispatching on every ingest-settle forever.
  private attempts = new Map<string, number>()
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
        // One-time target profiling (#94 issue 3): build the engagement's intelligence profile before the
        // first dispatch so every specialist brief carries it. Guarded inside — a no-op once built.
        await this.profile(model)
        const r = await SkillDispatch.run({
          sessionID: this.sessionID,
          concurrency: CONCURRENCY,
          resolveAgent: resolveSpecialistAgent,
          categories: allSpecialistCategories,
          spawn: (job) => this.spawn(job, model),
        }).catch((e) => {
          log.warn("skill dispatch pass failed", { sessionID: this.sessionID, err: String(e) })
          return { dispatched: [] as string[], noAgent: [] as string[], plan: {} as Record<string, number>, invSize: 0 }
        })
        SkillDispatchLog.record(this.sessionID, "plan", { invSize: r.invSize, plan: r.plan, dispatched: r.dispatched, noAgent: r.noAgent })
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
    SkillDispatchLog.record(this.sessionID, "dispatch", { category: job.category, agent: job.agent, child: child.id, units: job.units.length })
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
      // Floor completeness (#13) — do NOT blanket-mark the units tested. The agent's own
      // record_coverage_note(skill, asset) is what marks each floor unit covered, so skill_coverage counts
      // only what it ACTUALLY tested (no more "5 of 40, done"). Here we reconcile the units it did NOT
      // record: bump each one's attempt count, and past MAX_UNIT_ATTEMPTS give it up (not_applicable) so a
      // persistently-skipped unit stops re-dispatching. Units neither recorded nor capped stay outstanding
      // → re-dispatched next pass until the agent genuinely covers (or the cap retires) them.
      const done = SkillCoverage.doneKeys(this.sessionID)
      for (const u of job.units) {
        const key = SkillCoverage.key(u)
        if (done.has(key)) {
          this.attempts.delete(key)
          continue
        }
        const n = (this.attempts.get(key) ?? 0) + 1
        this.attempts.set(key, n)
        if (n >= MAX_UNIT_ATTEMPTS) {
          SkillCoverage.record(this.sessionID, u, "not_applicable", { by: "floor-cap", outcome: `not recorded after ${n} dispatches` })
          this.attempts.delete(key)
          SkillDispatchLog.record(this.sessionID, "cap", { category: job.category, skill: u.skill, target: u.target, attempts: n })
        }
      }
      const covered = job.units.filter((u) => done.has(SkillCoverage.key(u))).length
      SkillDispatchLog.record(this.sessionID, "complete", { category: job.category, outcome: "examined", units: job.units.length, recorded: covered, outstanding: job.units.length - covered })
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
      SkillDispatchLog.record(this.sessionID, "complete", { category: job.category, outcome: "failed", err: String(e).slice(0, 160) })
    }
  }

  // One-time target-profiling pass (#94 issue 3). Spawns the info-gathering specialist with the profiler
  // brief to read the captured traffic and record what the application IS (set_target_profile → store),
  // which SkillDispatch then injects into every specialist's brief. Guarded: a no-op once the engagement
  // has a profile, and skipped while there is no traffic to profile. Awaited by run() so the FIRST
  // dispatch already carries the profile; a failure/timeout is non-fatal (the brief degrades to no profile).
  private async profile(model: Model): Promise<void> {
    if (TargetProfile.has(this.sessionID)) return
    if (SkillInventory.inventory(this.sessionID).length === 0) return
    const agent = await resolveSpecialistAgent("info-gathering")
    if (!agent) return
    const child = await Session.create({ parentID: this.sessionID, title: `Profile target (@${agent})` })
    await InspectionTranscript.recordDispatch({ sessionID: this.sessionID, childSessionID: child.id, agent, label: "target-profile", model })
    SkillDispatchLog.record(this.sessionID, "profile-start", { agent, child: child.id })
    const run = SessionPrompt.prompt({ sessionID: child.id, agent, model, parts: [{ type: "text", text: PROFILER_PROMPT }] })
    run.catch(() => {})
    try {
      if (PROFILE_TIMEOUT_MS <= 0) await run
      else
        await withTimeout(run, PROFILE_TIMEOUT_MS, () => {
          log.warn("target profiler timed out — cancelling child", { child: child.id, sessionID: this.sessionID })
          SessionPrompt.cancel(child.id)
        })
      void InspectionTranscript.completeDispatch(child.id, "examined")
      SkillDispatchLog.record(this.sessionID, "profile-done", { built: TargetProfile.has(this.sessionID), child: child.id })
    } catch (e) {
      void InspectionTranscript.completeDispatch(child.id, "failed")
      log.warn("target profiler errored", { sessionID: this.sessionID, err: String(e) })
      SkillDispatchLog.record(this.sessionID, "profile-done", { built: TargetProfile.has(this.sessionID), err: String(e).slice(0, 160) })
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
