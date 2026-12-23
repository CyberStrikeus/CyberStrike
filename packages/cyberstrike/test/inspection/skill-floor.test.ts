import { describe, expect, test } from "bun:test"
import { SkillFloor } from "../../src/inspection/skill-floor"

type E = SkillFloor.EndpointFacts
const ep = (over: Partial<E>): E => ({
  key: "k",
  host: "app.example.com",
  path: "/",
  method: "GET",
  tech: [],
  hasParams: false,
  hasBody: false,
  hasId: false,
  isApi: false,
  isStatic: false,
  auth: "anonymous",
  ...over,
})
const applies = (a: SkillFloor.AppliesTo, e: E) => SkillFloor.applies(a, e)

describe("SkillFloor.applies — gates", () => {
  test("tech gate: intersection; empty = any", () => {
    expect(applies({ tech: ["nginx"] }, ep({ tech: ["nginx", "php"] }))).toBe(true)
    expect(applies({ tech: ["nginx"] }, ep({ tech: ["php"] }))).toBe(false)
    expect(applies({ tech: [] }, ep({ tech: ["iis"] }))).toBe(true) // tech-agnostic
    expect(applies({}, ep({ tech: ["iis"] }))).toBe(true) // absent = any
  })

  test("method gate: membership; empty = any", () => {
    expect(applies({ methods: ["POST"] }, ep({ method: "POST" }))).toBe(true)
    expect(applies({ methods: ["POST"] }, ep({ method: "GET" }))).toBe(false)
    expect(applies({ methods: [] }, ep({ method: "DELETE" }))).toBe(true)
  })

  test("endpoint shapes OR-matched; absent = any (non-static)", () => {
    const a: SkillFloor.AppliesTo = { endpoint: ["has_params", "has_body"] }
    expect(applies(a, ep({ hasBody: true }))).toBe(true) // matches via has_body
    expect(applies(a, ep({ hasParams: true }))).toBe(true)
    expect(applies(a, ep({}))).toBe(false) // neither
    expect(applies({ endpoint: ["any"] }, ep({}))).toBe(true)
    expect(applies({}, ep({}))).toBe(true)
  })

  test("static assets excluded unless skill opts in with 'static'", () => {
    const stat = ep({ isStatic: true, path: "/app.js" })
    expect(applies({ endpoint: ["any"] }, stat)).toBe(false) // 'any' does NOT include static
    expect(applies({ endpoint: ["has_params"] }, ep({ isStatic: true, hasParams: true }))).toBe(false)
    expect(applies({ endpoint: ["static"] }, stat)).toBe(true) // explicit opt-in
  })

  test("auth gate", () => {
    expect(applies({ auth: "authenticated" }, ep({ auth: "authenticated" }))).toBe(true)
    expect(applies({ auth: "authenticated" }, ep({ auth: "anonymous" }))).toBe(false)
    expect(applies({ auth: "any" }, ep({ auth: "anonymous" }))).toBe(true)
    expect(applies({}, ep({ auth: "authenticated" }))).toBe(true)
  })

  test("path_hints gate (substring or regex)", () => {
    expect(applies({ path_hints: ["/actuator"] }, ep({ path: "/actuator/env" }))).toBe(true)
    expect(applies({ path_hints: ["/actuator"] }, ep({ path: "/api/users" }))).toBe(false)
    expect(applies({ path_hints: ["elmah\\.axd$"] }, ep({ path: "/errors/elmah.axd" }))).toBe(true)
  })
})

describe("SkillFloor.build — units + dedup + scope", () => {
  const skills: SkillFloor.SkillDef[] = [
    { name: "tech-nginx", category: "configuration", appliesTo: { tech: ["nginx"], endpoint: ["any"], scope: "host" } },
    { name: "sqli-error-based", category: "input-validation", appliesTo: { endpoint: ["has_params", "has_body"], scope: "endpoint" } },
  ]
  const endpoints: E[] = [
    ep({ key: "e1", host: "app.example.com", tech: ["nginx"], hasParams: true, path: "/a" }),
    ep({ key: "e2", host: "app.example.com", tech: ["nginx"], hasBody: true, method: "POST", path: "/b" }),
    ep({ key: "e3", host: "api.example.com", tech: ["nginx"], path: "/c" }), // no params/body
  ]
  const floor = SkillFloor.build(skills, endpoints)

  test("host-scope skill = ONE unit per host (deduped across endpoints)", () => {
    const nginx = floor.filter((u) => u.skill === "tech-nginx")
    expect(nginx.length).toBe(2) // app.example.com, api.example.com
    expect(new Set(nginx.map((u) => u.target))).toEqual(new Set(["app.example.com", "api.example.com"]))
    expect(nginx.every((u) => u.scope === "host")).toBe(true)
  })

  test("endpoint-scope skill = one unit per matching endpoint (e3 has no params/body → excluded)", () => {
    const sqli = floor.filter((u) => u.skill === "sqli-error-based")
    expect(sqli.map((u) => u.target).sort()).toEqual(["e1", "e2"])
    expect(sqli.every((u) => u.scope === "endpoint")).toBe(true)
  })

  test("byCategory groups the floor", () => {
    const g = SkillFloor.byCategory(floor)
    expect(Object.keys(g).sort()).toEqual(["configuration", "input-validation"])
    expect(g["input-validation"].length).toBe(2)
  })
})
