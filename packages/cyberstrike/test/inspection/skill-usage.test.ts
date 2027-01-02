import { describe, expect, test } from "bun:test"
import { SkillUsage } from "../../src/inspection/skill-usage"

describe("SkillUsage.tally (per-agent/category accounting)", () => {
  test("counts pulled / tested / not_applicable / untested per agent+category", () => {
    const rows: SkillUsage.Row[] = [
      { agent: "wstg-input-validation", skill: "xss", category: "input-validation", status: "tested" },
      { agent: "wstg-input-validation", skill: "ssrf", category: "input-validation", status: "tested" },
      { agent: "wstg-input-validation", skill: "iis-specific", category: "input-validation", status: "not_applicable" },
      { agent: "wstg-input-validation", skill: "ssti", category: "input-validation", status: "loaded" },
      { agent: "wstg-authorization", skill: "broken-access-control", category: "authorization", status: "tested" },
    ]
    const out = SkillUsage.tally(rows)
    const iv = out.find((t) => t.agent === "wstg-input-validation")!
    expect(iv.pulled).toBe(4)
    expect(iv.tested).toBe(2)
    expect(iv.notApplicable).toBe(1)
    expect(iv.untested).toBe(1) // the "loaded" one it never closed
    const authz = out.find((t) => t.agent === "wstg-authorization")!
    expect(authz).toMatchObject({ pulled: 1, tested: 1, notApplicable: 0, untested: 0 })
  })

  test("missing category folds into (uncategorized); empty rows ⇒ empty report", () => {
    expect(SkillUsage.tally([])).toEqual([])
    const out = SkillUsage.tally([{ agent: "a", skill: "s", status: "loaded" }])
    expect(out[0]).toMatchObject({ category: "(uncategorized)", pulled: 1, untested: 1 })
  })
})
