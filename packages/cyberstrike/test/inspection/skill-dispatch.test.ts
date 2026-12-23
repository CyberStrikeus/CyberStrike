import { describe, expect, test } from "bun:test"
import { SkillDispatch } from "../../src/inspection/skill-dispatch"
import { SkillCoverage } from "../../src/inspection/skill-coverage"
import { SkillFloor } from "../../src/inspection/skill-floor"

const skills: SkillFloor.SkillDef[] = [
  { name: "tech-nginx", category: "configuration", appliesTo: { tech: ["nginx"], endpoint: ["any"], scope: "host" } },
  { name: "sqli-error-based", category: "input-validation", appliesTo: { endpoint: ["has_params"], scope: "endpoint" } },
]
const ep = (over: Partial<SkillFloor.EndpointFacts>): SkillFloor.EndpointFacts => ({
  key: "k", host: "h", path: "/", method: "GET", tech: [], hasParams: false, hasBody: false,
  hasId: false, isApi: false, isStatic: false, auth: "anonymous", ...over,
})
const inventory = [
  ep({ key: "e1", host: "h", tech: ["nginx"], hasParams: true }),
  ep({ key: "e2", host: "h", tech: ["nginx"], hasParams: false }),
]

describe("SkillDispatch.plan — per-category outstanding worklist", () => {
  test("composes floor × inventory, groups by category (no coverage yet)", () => {
    const p = SkillDispatch.plan(skills, inventory, new Set())
    expect(Object.keys(p).sort()).toEqual(["configuration", "input-validation"])
    expect(p["configuration"].map((u) => u.target)).toEqual(["h"]) // one host unit
    expect(p["input-validation"].map((u) => u.target)).toEqual(["e1"]) // only the params endpoint
  })

  test("already-worked units are dropped (incremental)", () => {
    const done = new Set([SkillCoverage.key({ skill: "tech-nginx", scope: "host", target: "h" })])
    const p = SkillDispatch.plan(skills, inventory, done)
    expect(p["configuration"]).toBeUndefined() // nginx host unit worked → category empty
    expect(p["input-validation"].map((u) => u.target)).toEqual(["e1"])
  })
})

describe("SkillDispatch.prompt", () => {
  test("names the category, the skills and their targets, with the work loop", () => {
    const p = SkillDispatch.plan(skills, inventory, new Set())
    const text = SkillDispatch.prompt("input-validation", p["input-validation"])
    expect(text).toContain("input-validation")
    expect(text).toContain("sqli-error-based")
    expect(text).toContain("e1")
    expect(text).toContain("skill load")
    expect(text).toContain("record_coverage_note")
  })

  test("injects universal methodology skills to load first", () => {
    const p = SkillDispatch.plan(skills, inventory, new Set())
    const text = SkillDispatch.prompt("input-validation", p["input-validation"], [
      { name: "active-hunt", description: "the standing hunt loop" },
    ])
    expect(text).toContain("skill load active-hunt")
    expect(text).toContain("the standing hunt loop")
    // the loaded methodology precedes the mandatory checklist
    expect(text.indexOf("active-hunt")).toBeLessThan(text.indexOf("MANDATORY"))
  })
})

describe("SkillDispatch.dispatch — orchestration (one agent per category, bounded)", () => {
  const unit = (target: string): SkillFloor.Unit => ({ skill: "s", category: "c", scope: "endpoint", target, host: "h", endpointKey: target })

  test("dispatches EVERY category with an agent (incl. empty floor → active-hunt only); no-agent recorded", async () => {
    const seen: Record<string, string> = {}
    const r = await SkillDispatch.dispatch(
      {
        "input-validation": [unit("e1")],
        "config-deployment": [unit("h1")],
        "weak-cryptography": [], // empty floor — still dispatched (active-hunt), NOT skipped (#94)
        llm: [unit("e2")], // no agent → noAgent
      },
      { resolveAgent: async (c) => (c === "llm" ? undefined : `wstg-${c}`), spawn: async (j) => void (seen[j.category] = j.agent) },
    )
    expect(r.dispatched.sort()).toEqual(["config-deployment", "input-validation", "weak-cryptography"])
    expect(r.noAgent).toEqual(["llm"])
    expect(seen["input-validation"]).toBe("wstg-input-validation")
    expect(seen["weak-cryptography"]).toBe("wstg-weak-cryptography") // empty floor still gets a specialist
  })

  test("never runs more than `concurrency` agents in flight", async () => {
    let inflight = 0
    let max = 0
    const plan = Object.fromEntries(["a", "b", "c", "d"].map((c) => [c, [unit(c)]]))
    await SkillDispatch.dispatch(plan, {
      concurrency: 2,
      resolveAgent: async (c) => `wstg-${c}`,
      spawn: async () => {
        inflight++
        max = Math.max(max, inflight)
        await new Promise((r) => setTimeout(r, 5))
        inflight--
      },
    })
    expect(max).toBeLessThanOrEqual(2)
    expect(max).toBeGreaterThan(1) // genuinely parallel, not serial
  })
})
