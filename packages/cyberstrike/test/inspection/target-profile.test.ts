import { describe, expect, test } from "bun:test"
import { TargetProfile } from "../../src/inspection/target-profile"

describe("TargetProfile.briefFrom (dispatch-brief rendering)", () => {
  test("no profile ⇒ empty string (brief degrades cleanly before the profiler runs)", () => {
    expect(TargetProfile.briefFrom(undefined)).toBe("")
  })

  test("renders every present field; hypotheses as sub-bullets", () => {
    const out = TargetProfile.briefFrom({
      company: "Acme Funds",
      appType: "fund-management portal",
      summary: "Lets managers move money between funds.",
      functions: ["transfer funds", "approve payouts"],
      sensitiveAreas: ["/Funds/Transfer"],
      hypotheses: ["can a viewer approve their own payout?", "is the transfer amount validated server-side?"],
    })
    expect(out).toContain("Acme Funds")
    expect(out).toContain("fund-management portal")
    expect(out).toContain("transfer funds; approve payouts")
    expect(out).toContain("/Funds/Transfer")
    expect(out).toContain("    - can a viewer approve their own payout?")
    expect(out).toContain("    - is the transfer amount validated server-side?")
  })

  test("omits absent fields (no empty lines for missing data)", () => {
    const out = TargetProfile.briefFrom({ summary: "A small internal tool." })
    expect(out).toContain("A small internal tool.")
    expect(out).not.toContain("Organization:")
    expect(out).not.toContain("Primary functions:")
    expect(out).not.toContain("Business-logic abuse hypotheses")
  })
})
