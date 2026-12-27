import { SkillFloor } from "./skill-floor"
import { SkillCoverage } from "./skill-coverage"
import { SkillInventory } from "./skill-inventory"
import { TargetProfile } from "./target-profile"
import { SkillIndex } from "@/skill/index-engine"

// Skill-driven dispatch PLANNING (#94): compose the coverage floor (applies_to × inventory), drop
// already-worked units (incremental), and group into each WSTG category agent's mandatory checklist.
// Pure core (testable) + a DB-backed wrapper + the per-category dispatch prompt. The actual spawning
// (integrating with InspectionDispatcher / Session) is wired separately on top of this.
export namespace SkillDispatch {
  // Pure: the per-category outstanding worklist. floor(skills × inventory) − already-worked, by category.
  export function plan(
    skills: SkillFloor.SkillDef[],
    inventory: SkillFloor.EndpointFacts[],
    done: Set<string>,
  ): Record<string, SkillFloor.Unit[]> {
    const floor = SkillFloor.build(skills, inventory)
    const outstanding = SkillCoverage.outstanding(floor, done)
    return SkillFloor.byCategory(outstanding)
  }

  // DB-backed: real inventory for the session × all applies_to-bearing skills, minus this session's
  // worked units. Returns category → units still to cover.
  export function planFor(sessionID: string): Record<string, SkillFloor.Unit[]> {
    return plan(SkillIndex.floorDefs(), SkillInventory.inventory(sessionID), SkillCoverage.doneKeys(sessionID))
  }

  // The dispatch prompt for one WSTG category agent, carrying its MANDATORY checklist (the outstanding
  // coverage units). The agent orients from traffic, pulls each skill, works the checks via Vortex, and
  // records coverage per unit. No signal is involved — the floor IS the work.
  export function prompt(
    category: string,
    units: SkillFloor.Unit[],
    methodology: { name: string; description: string }[] = [],
    profileBrief = "",
  ): string {
    const bySkill: Record<string, SkillFloor.Unit[]> = {}
    for (const u of units) (bySkill[u.skill] ??= []).push(u)

    const lines: string[] = [
      `You are the \`${category}\` WSTG specialist for this engagement.`,
      "",
    ]
    // Target intelligence (#94 issue 3): what the application IS, built once per engagement by the
    // profiler pass. Prepended before the checklist so every hunt reasons from the app's purpose and
    // business-logic, not only its endpoint shapes. Empty until the profiler has run (first pass).
    if (profileBrief) lines.push(profileBrief, "")
    if (methodology.length) {
      lines.push(
        "## First — load and follow the hunt methodology (do NOT work the checklist in isolation):",
        ...methodology.map((m) => `- \`skill load ${m.name}\` — ${m.description}`),
        "",
        "That loop is how you test what the library covers AND what it doesn't; the checklist below is its",
        "floor, worked inside the loop — not a standalone to tick and close.",
        "",
      )
    }
    lines.push(
      "Your MANDATORY coverage checklist for this session (do NOT skip any unit; you may ADD deeper",
      "hypotheses and search for more skills, but every unit below must be worked and recorded):",
      "",
    )
    for (const [skill, us] of Object.entries(bySkill)) {
      const hostScoped = us.filter((u) => u.scope === "host")
      const epScoped = us.filter((u) => u.scope === "endpoint")
      lines.push(`- **${skill}**`)
      if (hostScoped.length) lines.push(`    hosts: ${[...new Set(hostScoped.map((u) => u.target))].join(", ")}`)
      if (epScoped.length) lines.push(`    endpoints (${epScoped.length}): ${epScoped.slice(0, 20).map((u) => u.target).join(", ")}${epScoped.length > 20 ? " …" : ""}`)
    }
    lines.push(
      "",
      "For EACH unit:",
      "1. `skill load <name>` — load the full methodology (it tells you exactly what to check + how to report).",
      "2. Orient on the target via `web_get_session_context` / `vortex_query` (params, body, stack, auth, roles).",
      "3. Work the skill's checks against the target using `http_replay` / `http_replay_raw` / `inject_probe` /",
      "   the relevant infra-security tools — baseline vs probe, never a bare 200.",
      "4. Report a finding (aggregated per the skill's How-to-Report) OR, if clean, record coverage.",
      "5. `record_coverage_note` with `skill`=<this checklist skill's name> and `asset`=<the endpoint> for",
      "   EACH (skill, target) you work. This — and ONLY this — marks that floor unit covered. The engine",
      "   tracks the floor in code: a unit you do NOT record stays outstanding and is re-dispatched until you",
      "   do. You cannot \"finish\" by testing a few and stopping — only the units you record count.",
      "",
      "## The checklist is your FLOOR, not your ceiling — this is where the real findings come from",
      "A checklist worked mechanically finds mechanical bugs. The best findings come from REASONING over",
      "the full captured traffic like a sharp pentester with a complete Burp history. So, for YOUR domain:",
      "- `vortex_query` the ENTIRE captured corpus (all requests/responses/intercepted traffic, params,",
      "  object values, auth flows) — NOT only the checklist endpoints. The data is all there; use it.",
      "- Ask: what stands out? odd parameters, inconsistent auth, values that look like identifiers/secrets,",
      "  an endpoint that behaves differently from its siblings, something the stack shouldn't expose?",
      "- Form your OWN hypotheses from what you see and test them via the engine.",
      "You may NOT close your task having only ticked the checklist. Do this free exploration pass over the",
      "real data first; the floor guarantees coverage, this guarantees you actually hunted.",
    )
    return lines.join("\n")
  }

  export type Job = { category: string; agent: string; prompt: string; units: SkillFloor.Unit[]; inventorySize: number }

  // Re-hunt threshold (#94): a category whose floor is unchanged is re-dispatched for active-hunt only once
  // the captured traffic has grown by at least this many endpoints since it last ran — so each angle keeps
  // up with an incremental crawl, but a settled corpus stops re-dispatching. 0/invalid falls back to 8.
  const REHUNT_THRESHOLD = Math.max(1, Number(process.env.CYBERSTRIKE_SKILL_REHUNT_THRESHOLD) || 8)
  export type Spawn = (job: Job) => Promise<void>
  export type ResolveAgent = (category: string) => Promise<string | undefined>

  // Orchestration core (pure of the DB — plan is passed in, so it unit-tests without a session): resolve
  // each non-empty category to its WSTG specialist (category === SpecialistClass), spawn ONE agent per
  // category handed its FULL checklist (not one per unit — that is the N×M fan-out we are avoiding), and
  // bound the fan-out by concurrency. The agent records coverage per unit itself, so an incremental crawl
  // re-plans against SkillCoverage and only dispatches NEW units. Injected spawn keeps the live Session
  // machinery out of the test. escalation-hunter is unaffected: it still runs last, over what these find.
  export async function dispatch(
    plan: Record<string, SkillFloor.Unit[]>,
    opts: { resolveAgent: ResolveAgent; spawn: Spawn; concurrency?: number; methodology?: { name: string; description: string }[]; inventorySize?: number; profileBrief?: string },
  ): Promise<{ dispatched: string[]; noAgent: string[] }> {
    const jobs: Job[] = []
    const noAgent: string[] = []
    // No empty-skip here: run() decides the set (a category with an EMPTY floor is dispatched on purpose
    // so active-hunt still hunts that angle over the traffic, #94). Callers that pass only non-empty
    // categories get the same result.
    for (const [category, units] of Object.entries(plan)) {
      const agent = await opts.resolveAgent(category)
      if (!agent) {
        noAgent.push(category)
        continue
      }
      jobs.push({ category, agent, prompt: prompt(category, units, opts.methodology ?? [], opts.profileBrief ?? ""), units, inventorySize: opts.inventorySize ?? 0 })
    }
    const dispatched: string[] = []
    let next = 0
    const worker = async () => {
      while (next < jobs.length) {
        const job = jobs[next++]
        await opts.spawn(job)
        dispatched.push(job.category)
      }
    }
    await Promise.all(Array.from({ length: Math.min(Math.max(1, opts.concurrency ?? 3), jobs.length) }, worker))
    return { dispatched, noAgent }
  }

  // DB-backed entry: plan the floor for the session, then dispatch. This is the skill-driven replacement
  // for the signal-fed InspectionQueue → InspectionDispatcher entry (the queue's per-unit state is now
  // SkillCoverage). Wired to the ingest-settle seam in #8.
  export async function run(opts: {
    sessionID: string
    resolveAgent: ResolveAgent
    spawn: Spawn
    concurrency?: number
    // All agent-backed categories (#94): every one is dispatched at least once per session so each angle
    // hunts the traffic, even a category with no floor skill. Omit to dispatch only floor-matched categories.
    categories?: () => Promise<string[]>
  }): Promise<{ dispatched: string[]; noAgent: string[]; plan: Record<string, number>; invSize: number }> {
    // floorDefs/methodologyDefs are SYNC and do NOT build the skill index. The runner fires at
    // ingest-settle, which can be before any skill-tool use has lazily built it — so without this the
    // floor is empty and nothing dispatches. ensureBuilt is idempotent (no-op once built).
    await SkillIndex.ensureBuilt()
    const invSize = SkillInventory.inventory(opts.sessionID).length
    const floor = planFor(opts.sessionID) // categories WITH outstanding floor units (re-dispatch on new units)
    const toDispatch: Record<string, SkillFloor.Unit[]> = { ...floor }
    if (opts.categories) {
      // Every agent-backed category hunts its angle; skill-less ones carry an empty floor. Re-dispatch
      // active-hunt when the traffic has GROWN past the category's last-run watermark (incremental; settles
      // when the crawl stops) rather than a hard one-shot — the floor filling up over time (#10) then makes
      // this the common path as every category gains units.
      const marks = SkillCoverage.categoryWatermarks(opts.sessionID)
      for (const c of await opts.categories()) {
        if (c in toDispatch) continue // already queued with outstanding floor units
        const last = marks.get(c)
        if (last === undefined || invSize - last >= REHUNT_THRESHOLD) toDispatch[c] = []
      }
    }
    const result = await dispatch(toDispatch, { ...opts, methodology: SkillIndex.methodologyDefs(), inventorySize: invSize, profileBrief: TargetProfile.brief(opts.sessionID) })
    const plan = Object.fromEntries(Object.entries(toDispatch).map(([c, u]) => [c, u.length]))
    return { ...result, plan, invSize }
  }
}
