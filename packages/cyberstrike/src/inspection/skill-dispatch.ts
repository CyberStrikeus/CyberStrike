import { SkillFloor } from "./skill-floor"
import { SkillCoverage } from "./skill-coverage"
import { SkillInventory } from "./skill-inventory"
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
  export function prompt(category: string, units: SkillFloor.Unit[]): string {
    const bySkill: Record<string, SkillFloor.Unit[]> = {}
    for (const u of units) (bySkill[u.skill] ??= []).push(u)

    const lines: string[] = [
      `You are the \`${category}\` WSTG specialist for this engagement.`,
      "",
      "Your MANDATORY coverage checklist for this session (do NOT skip any unit; you may ADD deeper",
      "hypotheses and search for more skills, but every unit below must be worked and recorded):",
      "",
    ]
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
      "5. `record_coverage_note` for the (skill, target) so it is marked worked (and not re-dispatched).",
      "",
      "Then look for any further in-category hypotheses the traffic suggests; add + work them; stop when the",
      "checklist and your added hypotheses are resolved.",
    )
    return lines.join("\n")
  }
}
