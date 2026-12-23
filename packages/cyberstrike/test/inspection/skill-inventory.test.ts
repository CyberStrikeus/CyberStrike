import { describe, expect, test } from "bun:test"
import { SkillInventory } from "../../src/inspection/skill-inventory"

describe("SkillInventory.techFromHeaders", () => {
  test("Server header → server stack", () => {
    expect(SkillInventory.techFromHeaders([{ name: "Server", value: "Microsoft-IIS/10.0" }])).toContain("iis")
    expect(SkillInventory.techFromHeaders([{ name: "Server", value: "nginx/1.25.3" }])).toContain("nginx")
    expect(SkillInventory.techFromHeaders([{ name: "Server", value: "openresty" }])).toContain("nginx")
    expect(SkillInventory.techFromHeaders([{ name: "Server", value: "Apache/2.4.52" }])).toContain("apache")
  })

  test("ASP.NET inferred from X-Powered-By or X-AspNet-Version (adds dotnet)", () => {
    const t1 = SkillInventory.techFromHeaders([{ name: "X-Powered-By", value: "ASP.NET" }])
    expect(t1).toEqual(expect.arrayContaining(["aspnet", "dotnet"]))
    const t2 = SkillInventory.techFromHeaders([{ name: "X-AspNet-Version", value: "4.0.30319" }])
    expect(t2).toEqual(expect.arrayContaining(["aspnet", "dotnet"]))
  })

  test("PHP / Express", () => {
    expect(SkillInventory.techFromHeaders([{ name: "X-Powered-By", value: "PHP/8.2.1" }])).toContain("php")
    expect(SkillInventory.techFromHeaders([{ name: "X-Powered-By", value: "Express" }])).toEqual(
      expect.arrayContaining(["express", "node"]),
    )
  })

  test("object-shaped headers + string JSON both parse; empty → []", () => {
    expect(SkillInventory.techFromHeaders({ server: "nginx" })).toContain("nginx")
    expect(SkillInventory.techFromHeaders('[{"name":"Server","value":"nginx"}]')).toContain("nginx")
    expect(SkillInventory.techFromHeaders(null)).toEqual([])
    expect(SkillInventory.techFromHeaders("not json")).toEqual([])
  })
})

describe("SkillInventory.deriveFacts", () => {
  const base: SkillInventory.Row = {
    key_hash: "kh1",
    host: "api.example.com",
    canonical_path: "/api/v1/users/{id}",
    normalized_path: null,
    method: "GET",
    query_hash: null,
    body_hash: null,
    response_content_type: "application/json",
    response_headers: null,
    credential_id: null,
  }

  test("maps shapes from row fields", () => {
    const f = SkillInventory.deriveFacts({ ...base, query_hash: "q", body_hash: "b", credential_id: "wcr_1" }, ["nginx"])
    expect(f.key).toBe("kh1")
    expect(f.hasParams).toBe(true)
    expect(f.hasBody).toBe(true)
    expect(f.hasId).toBe(true) // {id} segment
    expect(f.isApi).toBe(true) // /api/ + json
    expect(f.isStatic).toBe(false)
    expect(f.auth).toBe("authenticated")
    expect(f.tech).toEqual(["nginx"])
  })

  test("static asset detected from extension/content-type; anonymous when no credential", () => {
    const f = SkillInventory.deriveFacts(
      { ...base, canonical_path: "/assets/app.js", response_content_type: "application/javascript" },
      [],
    )
    expect(f.isStatic).toBe(true)
    expect(f.auth).toBe("anonymous")
  })

  test("numeric id segment also counts as has_id; html page is not api/static", () => {
    const f = SkillInventory.deriveFacts(
      { ...base, canonical_path: "/orders/4821", response_content_type: "text/html" },
      [],
    )
    expect(f.hasId).toBe(true)
    expect(f.isApi).toBe(false)
    expect(f.isStatic).toBe(false)
  })
})
