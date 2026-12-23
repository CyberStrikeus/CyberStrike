import { describe, expect, test } from "bun:test"
import { SkillCoverage } from "../../src/inspection/skill-coverage"
import { SkillFloor } from "../../src/inspection/skill-floor"

const u = (skill: string, scope: SkillFloor.Scope, target: string): SkillFloor.Unit => ({
  skill,
  category: "input-validation",
  scope,
  target,
  host: "app.example.com",
  endpointKey: scope === "endpoint" ? target : undefined,
})

describe("SkillCoverage.outstanding (incremental worklist)", () => {
  const floor = [u("sqli-error-based", "endpoint", "e1"), u("sqli-error-based", "endpoint", "e2"), u("tech-iis", "host", "app.example.com")]

  test("drops units already worked, keeps the rest (dedup across crawl growth)", () => {
    const done = new Set([SkillCoverage.key({ skill: "sqli-error-based", scope: "endpoint", target: "e1" })])
    const out = SkillCoverage.outstanding(floor, done)
    expect(out.map((x) => x.target).sort()).toEqual(["app.example.com", "e2"])
  })

  test("empty done ⇒ whole floor; all done ⇒ empty", () => {
    expect(SkillCoverage.outstanding(floor, new Set()).length).toBe(3)
    const allKeys = new Set(floor.map(SkillCoverage.key))
    expect(SkillCoverage.outstanding(floor, allKeys).length).toBe(0)
  })

  test("key distinguishes skill, scope and target", () => {
    const a = SkillCoverage.key({ skill: "x", scope: "host", target: "h" })
    const b = SkillCoverage.key({ skill: "x", scope: "endpoint", target: "h" })
    const c = SkillCoverage.key({ skill: "y", scope: "host", target: "h" })
    expect(new Set([a, b, c]).size).toBe(3)
  })
})
