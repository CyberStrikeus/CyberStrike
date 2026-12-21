import { describe, expect, test } from "bun:test"
import { hypothesisGate } from "../../src/tool/coverage-note"

describe("hypothesisGate — code-enforced hypothesis loop (#87)", () => {
  test("refuses when no todos were written (loop skipped)", () => {
    const msg = hypothesisGate([])
    expect(msg).toBeDefined()
    expect(msg).toContain("write your hypotheses")
  })

  test("refuses while any todo is still open (untested hypothesis)", () => {
    const msg = hypothesisGate([
      { status: "completed" },
      { status: "in_progress" },
      { status: "pending" },
    ])
    expect(msg).toBeDefined()
    expect(msg).toContain("2 todo(s) are still open")
  })

  test("allows once every todo is resolved (completed/cancelled)", () => {
    expect(hypothesisGate([{ status: "completed" }, { status: "cancelled" }])).toBeUndefined()
  })
})
