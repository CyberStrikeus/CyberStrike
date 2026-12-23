import { Database, eq } from "../storage/db"
import { RequestTable } from "../session/session.sql"
import { SkillFloor } from "./skill-floor"

// Builds the endpoint inventory the skill-floor needs, DIRECTLY from the captured traffic — no signals.
// Pure derivation (testable) + a thin DB read. `tech` is host-level, derived deterministically from the
// observed response headers (Server / X-Powered-By / X-AspNet-*), NOT from any engine signal.
export namespace SkillInventory {
  const STATIC_EXT = /\.(?:js|mjs|css|map|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|eot|otf|mp4|webm|mp3|pdf|wasm)(?:$|\?)/i
  const ID_SEG = /\/(?:\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\{[^}]+\})(?:\/|$)/i

  // Normalize a stored response_headers value (JSON array of {name,value} OR an object) to a lowercased map.
  function headerMap(raw: unknown): Record<string, string> {
    const out: Record<string, string> = {}
    let parsed = raw
    if (typeof raw === "string") {
      try {
        parsed = JSON.parse(raw)
      } catch {
        return out
      }
    }
    if (Array.isArray(parsed)) {
      for (const h of parsed) {
        if (h && typeof h.name === "string") out[h.name.toLowerCase()] = String(h.value ?? "")
      }
    } else if (parsed && typeof parsed === "object") {
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) out[k.toLowerCase()] = String(v ?? "")
    }
    return out
  }

  // Deterministic stack fingerprint from response headers → slugs matching skills' applies_to.tech.
  export function techFromHeaders(raw: unknown): string[] {
    const h = headerMap(raw)
    const tech = new Set<string>()
    const server = (h["server"] ?? "").toLowerCase()
    const powered = (h["x-powered-by"] ?? "").toLowerCase()

    if (server.includes("microsoft-iis")) tech.add("iis")
    if (server.includes("nginx") || server.includes("openresty")) tech.add("nginx")
    if (server.includes("apache")) tech.add("apache")
    if (server.includes("litespeed")) tech.add("litespeed")
    if (server.includes("caddy")) tech.add("caddy")
    if (server.includes("cloudflare")) tech.add("cloudflare")
    if (server.includes("envoy")) tech.add("envoy")

    if (powered.includes("asp.net") || "x-aspnet-version" in h || "x-aspnetmvc-version" in h) {
      tech.add("aspnet")
      tech.add("dotnet")
    }
    if (powered.includes("php") || "x-php-version" in h) tech.add("php")
    if (powered.includes("express")) {
      tech.add("express")
      tech.add("node")
    }
    if (powered.includes("servlet") || "x-tomcat" in h) tech.add("tomcat")
    if ("x-drupal-cache" in h || powered.includes("drupal")) tech.add("drupal")
    if ((h["x-generator"] ?? "").toLowerCase().includes("wordpress")) tech.add("wordpress")
    return [...tech]
  }

  export interface Row {
    key_hash: string | null
    host: string | null
    canonical_path: string | null
    normalized_path: string | null
    method: string | null
    query_hash: string | null
    body_hash: string | null
    response_content_type: string | null
    response_headers: unknown
    credential_id: string | null
  }

  function isStatic(path: string, contentType: string): boolean {
    if (STATIC_EXT.test(path)) return true
    const ct = contentType.toLowerCase()
    return /^(?:image|font|audio|video)\//.test(ct) || ct.includes("text/css") || ct.includes("javascript") || ct.includes("ecmascript")
  }

  function isApi(path: string, contentType: string): boolean {
    const ct = contentType.toLowerCase()
    if (/\/api(?:\/|$)/i.test(path)) return true
    return ct.includes("json") || (ct !== "" && !ct.includes("html") && !ct.includes("text/"))
  }

  // Derive one endpoint's facts. `hostTech` is the union of stacks observed across the whole host.
  export function deriveFacts(row: Row, hostTech: string[]): SkillFloor.EndpointFacts {
    const path = row.canonical_path || row.normalized_path || "/"
    const ct = row.response_content_type ?? ""
    return {
      key: row.key_hash ?? `${row.method ?? "GET"} ${path}`,
      host: row.host ?? "",
      path,
      method: row.method ?? "GET",
      tech: hostTech,
      hasParams: !!row.query_hash,
      hasBody: !!row.body_hash,
      hasId: ID_SEG.test(path),
      isApi: isApi(path, ct),
      isStatic: isStatic(path, ct),
      auth: row.credential_id ? "authenticated" : "anonymous",
    }
  }

  // Read a session's captured traffic → one EndpointFacts per distinct endpoint (key_hash), with
  // host-level tech aggregated across all of that host's responses. Static/synthetic rows are kept
  // (the floor-builder excludes static where appropriate).
  export function inventory(sessionID: string): SkillFloor.EndpointFacts[] {
    const rows = Database.use((db) =>
      db
        .select({
          key_hash: RequestTable.key_hash,
          host: RequestTable.host,
          canonical_path: RequestTable.canonical_path,
          normalized_path: RequestTable.normalized_path,
          method: RequestTable.method,
          query_hash: RequestTable.query_hash,
          body_hash: RequestTable.body_hash,
          response_content_type: RequestTable.response_content_type,
          response_headers: RequestTable.response_headers,
          credential_id: RequestTable.credential_id,
        })
        .from(RequestTable)
        .where(eq(RequestTable.session_id, sessionID))
        .all(),
    ) as Row[]

    // Aggregate host → tech union across all responses of that host.
    const hostTech: Record<string, Set<string>> = {}
    for (const r of rows) {
      const host = r.host ?? ""
      hostTech[host] ??= new Set()
      for (const t of techFromHeaders(r.response_headers)) hostTech[host].add(t)
    }

    // One representative per key_hash (first seen).
    const seen = new Set<string>()
    const out: SkillFloor.EndpointFacts[] = []
    for (const r of rows) {
      const key = r.key_hash ?? ""
      if (!key || seen.has(key)) continue
      seen.add(key)
      out.push(deriveFacts(r, [...(hostTech[r.host ?? ""] ?? [])]))
    }
    return out
  }
}
