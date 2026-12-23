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
})
