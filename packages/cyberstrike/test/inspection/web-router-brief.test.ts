import { describe, expect, test } from "bun:test"
import { WebInspectionRouter } from "../../src/inspection/web-router"
import type { Evidence, InspectionTarget } from "@cyberstrike-io/plugin"

const router = new WebInspectionRouter()
const target: InspectionTarget = { key: "k", label: "/api/users/{id}", meta: { method: "GET" } }

// NOTE: without a resolved class→agent map (no prior resolve()), the brief falls back to showing all
// signals — which lets us assert the deterministic playbook + loop rendering directly. Per-specialist
// FILTERING is exercised by the real dispatch (resolve() runs just before prompt()).
describe("WebInspectionRouter.prompt — per-signal actionable brief (#87)", () => {
  test("expands a routed signal into its category directive + a todo + add_intel line", () => {
    const evidence: Evidence[] = [{ type: "signal", value: "injection:input-validation" }]
    const out = router.prompt(target, evidence, "wstg-input-validation")
    expect(out).toContain("## Your signals on this endpoint")
    expect(out).toContain("1. [injection]")
    expect(out).toContain("Enumerate the FULL parameter set") // the injection directive
    expect(out).toContain("Create a todo for this, work it, then add_intel")
  })

  test("instructs the iterative, in-domain hypothesis loop after the signals", () => {
    const evidence: Evidence[] = [{ type: "signal", value: "access-control:authorization" }]
    const out = router.prompt(target, evidence, "wstg-authorization")
    expect(out).toContain("IDOR / BOLA / BFLA candidate") // access-control directive
    expect(out).toContain("stay in YOUR domain")
    expect(out).toContain("Re-check for")
    expect(out).toContain("do not cross into them")
  })

  test("an unmapped signal category still shows (raw value), never dropped", () => {
    const evidence: Evidence[] = [{ type: "signal", value: "some-new-category:authorization" }]
    const out = router.prompt(target, evidence, "wstg-authorization")
    expect(out).toContain("[some-new-category]")
    expect(out).toContain("some-new-category:authorization") // raw value kept when no directive
  })

  test("still lists credentials, roles and object values", () => {
    const evidence: Evidence[] = [
      { type: "credential", value: "cred_admin" },
      { type: "role", value: "admin" },
      { type: "object_value", value: "42" },
      { type: "signal", value: "injection:input-validation" },
    ]
    const out = router.prompt(target, evidence, "wstg-input-validation")
    expect(out).toContain("- Credentials now available: cred_admin")
    expect(out).toContain("- Roles discovered: admin")
    expect(out).toContain("- Object values to try: 42")
  })
})
