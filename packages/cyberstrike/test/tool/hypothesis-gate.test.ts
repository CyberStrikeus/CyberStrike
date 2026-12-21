import { describe, expect, test } from "bun:test"
import { hypothesisGate } from "../../src/tool/coverage-note"

describe("hypothesisGate — code-enforced skills + hypothesis loop (#87)", () => {
  test("refuses when the agent has not pulled its category skills", () => {
    const msg = hypothesisGate([{ status: "completed" }], false)
    expect(msg).toBeDefined()
    expect(msg).toContain("pull your category's skills")
  })

  test("refuses when skills pulled but no todos were written (loop skipped)", () => {
    const msg = hypothesisGate([], true)
    expect(msg).toBeDefined()
    expect(msg).toContain("write your hypotheses")
  })

  test("refuses while any todo is still open (untested hypothesis)", () => {
    const msg = hypothesisGate([{ status: "completed" }, { status: "in_progress" }, { status: "pending" }], true)
    expect(msg).toBeDefined()
    expect(msg).toContain("2 todo(s) are still open")
  })

  test("allows once skills pulled and every todo resolved", () => {
    expect(hypothesisGate([{ status: "completed" }, { status: "cancelled" }], true)).toBeUndefined()
  })
})
