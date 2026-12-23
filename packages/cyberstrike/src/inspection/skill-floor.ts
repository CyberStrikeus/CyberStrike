// Skill-driven coverage FLOOR builder (issue #94, backbone).
//
// Pure, deterministic matcher: given each skill's machine-readable `applies_to` and the session's
// endpoint inventory, produce the MANDATORY set of coverage units a category agent must work. This is
// the floor (nothing applicable is skipped); the agent adds depth/breadth on top but may not drop a unit.
//
// Deliberately dependency-free (no DB, no skill loader, no Vortex) so it is fully unit-testable. The
// wiring layer (inventory from the Vortex index; applies_to from loaded skills; dispatch per category)
// is built on top of this and feeds it these plain structures.
export namespace SkillFloor {
  export type Shape = "has_params" | "has_body" | "has_id" | "is_api" | "static" | "any"
  export type Auth = "any" | "authenticated" | "anonymous"
  export type Scope = "host" | "endpoint"

  // The `applies_to` frontmatter block. Every field is optional; an absent/empty field means "any"
  // for that dimension (the widest match).
  export interface AppliesTo {
    tech?: string[]
    methods?: string[]
    endpoint?: Shape[]
    auth?: Auth
    scope?: Scope
    path_hints?: string[]
  }

  export interface SkillDef {
    name: string
    category: string
    appliesTo: AppliesTo
  }

  // One endpoint as the floor-builder needs to see it — derived from the Vortex index by the wiring layer.
  export interface EndpointFacts {
    key: string // stable endpoint identity (key_hash)
    host: string
    path: string
    method: string
    tech: string[] // host stack fingerprint slugs (e.g. ["nginx","php"])
    hasParams: boolean
    hasBody: boolean
    hasId: boolean
    isApi: boolean
    isStatic: boolean
    auth: "authenticated" | "anonymous"
  }

  // A mandatory coverage unit. scope=host ⇒ target is the host (one unit per host); scope=endpoint ⇒
  // target is the endpoint key (one unit per endpoint).
  export interface Unit {
    skill: string
    category: string
    scope: Scope
    target: string
    host: string
    endpointKey?: string
  }

  const lower = (s: string) => s.toLowerCase()

  function techGate(a: AppliesTo, e: EndpointFacts): boolean {
    if (!a.tech || a.tech.length === 0) return true // tech-agnostic
    const want = new Set(a.tech.map(lower))
    return e.tech.some((t) => want.has(lower(t)))
  }

  function methodGate(a: AppliesTo, e: EndpointFacts): boolean {
    if (!a.methods || a.methods.length === 0) return true
    return a.methods.map(lower).includes(lower(e.method))
  }

  function hasShape(e: EndpointFacts, shape: Shape): boolean {
    if (shape === "any") return true
    if (shape === "has_params") return e.hasParams
    if (shape === "has_body") return e.hasBody
    if (shape === "has_id") return e.hasId
    if (shape === "is_api") return e.isApi
    if (shape === "static") return e.isStatic
    return false
  }

  // Shape predicates are OR-matched. Static assets are excluded UNLESS a skill explicitly opts in with
  // "static" — we never fuzz CSS/JS/images for SQLi/authz etc.
  function endpointGate(a: AppliesTo, e: EndpointFacts): boolean {
    const shapes = a.endpoint && a.endpoint.length ? a.endpoint : (["any"] as Shape[])
    if (e.isStatic) return shapes.includes("static")
    if (shapes.includes("any")) return true
    return shapes.some((s) => s !== "static" && hasShape(e, s))
  }

  function authGate(a: AppliesTo, e: EndpointFacts): boolean {
    const want = a.auth ?? "any"
    return want === "any" || want === e.auth
  }

  function matchesHint(hint: string, path: string): boolean {
    if (path.includes(hint)) return true
    try {
      return new RegExp(hint).test(path)
    } catch {
      return false // a non-regex hint already covered by the substring check above
    }
  }

  function pathGate(a: AppliesTo, e: EndpointFacts): boolean {
    if (!a.path_hints || a.path_hints.length === 0) return true
    return a.path_hints.some((h) => matchesHint(h, e.path))
  }

  // Does this skill apply to this endpoint? Gates are ANDed across dimensions; `endpoint` shapes are
  // ORed within. Pure — no side effects.
  export function applies(a: AppliesTo, e: EndpointFacts): boolean {
    return techGate(a, e) && methodGate(a, e) && endpointGate(a, e) && authGate(a, e) && pathGate(a, e)
  }

  // Build the deduped floor: for every (skill, endpoint) pair that applies, emit a unit keyed by the
  // skill's scope (host → per host, endpoint → per endpoint). Deterministic + order-stable.
  export function build(skills: SkillDef[], endpoints: EndpointFacts[]): Unit[] {
    const seen = new Set<string>()
    const out: Unit[] = []
    for (const s of skills) {
      const scope = s.appliesTo.scope ?? "endpoint"
      for (const e of endpoints) {
        if (!applies(s.appliesTo, e)) continue
        const target = scope === "host" ? e.host : e.key
        const id = `${s.name}\u0000${scope}\u0000${target}`
        if (seen.has(id)) continue
        seen.add(id)
        out.push({
          skill: s.name,
          category: s.category,
          scope,
          target,
          host: e.host,
          endpointKey: scope === "endpoint" ? e.key : undefined,
        })
      }
    }
    return out
  }

  // Group the floor by category (the per-category agent's mandatory checklist).
  export function byCategory(units: Unit[]): Record<string, Unit[]> {
    const out: Record<string, Unit[]> = {}
    for (const u of units) (out[u.category] ??= []).push(u)
    return out
  }
}
