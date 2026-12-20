// http_replay / http_replay_raw — the agent-facing tool surface for the replay
// engine (docs/http-replay-engine-design.md §3.14). Thin CS glue over the
// verified engine in ../replay: resolve a captured request, apply mutations (or
// take raw bytes), send it through a governed backend, and hand back FACTS
// (status, timing, reflection, error signatures, a curl-equivalent) — never a
// verdict. Modeled on tool/inject-probe.ts (request resolution + scope guard).
//
// Payloads travel as request DATA through the engine, never a shell — this is
// the whole point: it replaces the curl-in-bash confirm/weaponize path.

import z from "zod"
import { Tool } from "./tool"
import { Session } from "../session"
import { Request } from "../session/request"
import { WebCredential, COMMON_AUTH_HEADERS } from "../session/web/web-credential"
import { HttpMessage } from "../replay/message"
import { Apply } from "../replay/apply"
import { Send } from "../replay/send"
import { BackendSocket } from "../replay/backend-socket"
import { ReplayResponse } from "../replay/response"
import { Observe } from "../replay/observe"
import { Mutate } from "../replay/mutate"
import { Batch } from "../replay/batch"
import { vortexRegisterCanary, vortexScanProbeResponse } from "../session/web/vortex-bridge"
import { governedSend, governorsFor } from "../replay/govern"
import { Liveness } from "../session/web/liveness"
import { Verification } from "../inspection/verification"

// Encode codecs mirrored as a zod enum for the tool schema (kept in sync with
// Encode.Codec in ../replay/encode.ts).
const CODEC = z.enum([
  "url",
  "url-all",
  "url-double",
  "base64",
  "base64url",
  "hex",
  "html-dec",
  "html-hex",
  "unicode",
  "upper",
  "lower",
])

const MUTATION = z.object({
  op: z.enum([
    "set-query",
    "add-query",
    "remove-query",
    "set-header",
    "add-header",
    "remove-header",
    "set-body",
    "set-method",
    "set-target",
    "body-merge",
    "body-set-field",
    "body-remove-field",
    "set-cookie",
    "remove-cookie",
    "set-path-param",
  ]),
  name: z
    .string()
    .optional()
    .describe(
      "param/header/cookie name, JSON field dot-path (body-set-field/body-remove-field), or path segment position as a 0-based string for set-path-param — the position COUNTS the leading empty segment, so in `/rest/products/1/reviews` the id `1` is position 3 (segments: ['', 'rest', 'products', '1', 'reviews']). To rewrite a path id, prefer `set-target` (full request-target) to avoid position miscounts. Required for query/header/cookie/body-field/path-param ops.",
    ),
  value: z
    .string()
    .optional()
    .describe(
      "new value; the method for set-method, the request-target for set-target, JSON string for body-merge, new path segment value for set-path-param",
    ),
  encode: z
    .array(CODEC)
    .optional()
    .describe('encode pipeline applied to value before it is set (e.g. ["url","url"] for double-encode)'),
})

// Compare side — each side of a compare can independently set credential,
// unauthenticated, and mutations.
const COMPARE_SIDE = z.object({
  credential: z.string().optional().describe("Credential ID to use for this side of the comparison"),
  unauthenticated: z.boolean().optional().describe("Strip all auth headers for this side"),
  mutations: z.array(MUTATION).optional().describe("Mutations specific to this side"),
})

// Derive a sendable origin (scheme://host[:port]) from a captured request.
export function originOf(request: Request.Info): string | { error: string } {
  const host = request.host ?? (request.origin ? safeURL(request.origin)?.host : undefined)
  if (!host) return { error: "request has no host/origin — cannot resolve a sendable origin" }
  if (request.origin) return request.origin.replace(/\/+$/, "")
  const scheme = request.scheme ?? "http"
  const port = request.port ? `:${request.port}` : ""
  return `${scheme}://${host}${port}`
}

function safeURL(u: string): URL | undefined {
  try {
    return new URL(u)
  } catch {
    return undefined
  }
}

// Every attack request must target a host the crawl already captured — closes
// the SSRF-shaped hole where a mutated Host/target could aim at an arbitrary
// host. Empty allowlist is refused, not waved through.
export function inScope(sessionID: string, host: string): boolean {
  const allowed = new Set(
    Request.get(sessionID)
      .map((r) => r.host)
      .filter((h): h is string => Boolean(h)),
  )
  return allowed.size > 0 && allowed.has(host)
}

// Build a base message + origin from a constructed target (the FALLBACK source
// when no captured request_id is given). Mirrors what HttpMessage.parse would
// produce for a captured request, so all downstream modes treat it identically.
function buildFromTarget(t: {
  method: string
  url: string
  headers?: Record<string, string>
  body?: string
}): { baseMsg: HttpMessage.Request; origin: string } | { error: string } {
  const url = safeURL(t.url)
  if (!url) return { error: `Invalid target url "${t.url}".` }
  const headers: HttpMessage.Header[] = [{ name: "Host", value: url.host }]
  if (t.headers) for (const [name, value] of Object.entries(t.headers)) headers.push({ name, value: String(value) })
  const body = t.body != null ? new TextEncoder().encode(t.body) : new Uint8Array(0)
  if (body.length > 0 && !headers.some((h) => h.name.toLowerCase() === "content-length")) {
    headers.push({ name: "Content-Length", value: String(body.length) })
  }
  const baseMsg: HttpMessage.Request = {
    method: t.method.toUpperCase(),
    target: (url.pathname || "/") + url.search,
    version: "HTTP/1.1",
    headers,
    body,
  }
  return { baseMsg, origin: `${url.protocol}//${url.host}` }
}

const REPLAY_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const

// A constructed-target exploit that actually elicited a response is real traffic we sent to an in-scope
// host — persist it as a captured request so it becomes first-class: a stable request_id, retestable, and
// able to mint a verification_token for the triage gate. Without this a constructed-target confirmation
// had only a synthetic `replay:` id and no token, so the finding it proved stayed stuck in draft (#105).
// Returns the new request_id (undefined if there was no response, or the method isn't one we store).
function persistConstructed(
  sessionID: string,
  msg: HttpMessage.Request,
  origin: string,
  result: ReplayResponse.Result,
): string | undefined {
  const res = result.response
  if (!res) return undefined
  const method = msg.method.toUpperCase()
  if (!(REPLAY_METHODS as readonly string[]).includes(method)) return undefined
  const ou = safeURL(origin)
  const headers: Record<string, string> = {}
  for (const h of res.headers) headers[h.name] = h.value
  const row = Request.add({
    sessionID,
    method: method as (typeof REPLAY_METHODS)[number],
    normalizedPath: msg.target,
    rawRequest: HttpMessage.toString(msg),
    scheme: ou?.protocol === "https:" ? "https" : "http",
    host: ou?.hostname,
    port: ou?.port ? Number(ou.port) : undefined,
    origin,
    response: { status: res.status, headers, body: new TextDecoder("latin1").decode(res.body) },
  })
  return row?.id
}

const BODY_PREVIEW = 4096

function summarize(result: ReplayResponse.Result, marker?: string): Record<string, unknown> {
  if (result.error) {
    return { sent: true, error: result.error, timing: result.timing, attempts: (result as Send.Result).attempts }
  }
  const res = result.response!
  const bodyText = new TextDecoder("latin1").decode(res.body)
  const out: Record<string, unknown> = {
    status: res.status,
    reason: res.reason,
    timing_ms: Math.round(result.timing.totalMs),
    ttfb_ms: result.timing.ttfbMs !== undefined ? Math.round(result.timing.ttfbMs) : undefined,
    response_headers: res.headers.slice(0, 40),
    body_len: res.body.length,
    body_preview: bodyText.slice(0, BODY_PREVIEW),
    body_truncated: res.body.length > BODY_PREVIEW,
    error_signatures: Observe.errorSignatures(res.body),
    attempts: (result as Send.Result).attempts,
  }
  if (marker) out.reflection = Observe.reflection(res.body, marker)
  return out
}

// ── Auth helpers ──────────────────────────────────────────────────────────────

export function stripAuthHeaders(msg: HttpMessage.Request): HttpMessage.Request {
  let out = msg
  for (const h of COMMON_AUTH_HEADERS) {
    out = Mutate.removeHeader(out, h)
  }
  return out
}

export function applyCredential(msg: HttpMessage.Request, credentialID: string): HttpMessage.Request | { error: string } {
  const cred = WebCredential.getById(credentialID)
  if (!cred) return { error: `Credential "${credentialID}" not found in this session.` }
  // Auth is per-origin: apply the identity's auth FOR THE TARGET HOST only. If this identity never
  // authenticated to this host, its auth set is empty and the request goes out unauthenticated (a
  // truthful "this identity has no session here"), instead of injecting another host's session.
  const host = (msg.headers.find((h) => h.name.toLowerCase() === "host")?.value ?? "").toLowerCase()
  const auth = WebCredential.authForHost(cred.authByHost, host)
  let out = stripAuthHeaders(msg)
  for (const [name, value] of Object.entries(auth)) {
    out = Mutate.setHeader(out, name, value)
  }
  return out
}

function applyAuthParams(
  msg: HttpMessage.Request,
  opts: { credential?: string; unauthenticated?: boolean },
): HttpMessage.Request | { error: string } {
  if (opts.unauthenticated) return stripAuthHeaders(msg)
  if (opts.credential) return applyCredential(msg, opts.credential)
  return msg
}

// ── Governed send wrapper ─────────────────────────────────────────────────────

// Thin adapter over the shared governed-send primitive (replay/govern). Keeps this
// tool's snake_case option shape at its many call sites while the budget/breaker/
// Send.governed logic lives in ONE place, reused by the webhook smart tools too.
export async function sendGoverned(
  msg: HttpMessage.Request,
  origin: string,
  opts: {
    insecure_tls?: boolean
    total_timeout_ms?: number
    follow_redirects?: boolean
    signal?: AbortSignal
    session?: string
  },
): Promise<Send.Result> {
  return governedSend(msg, origin, {
    insecureTls: opts.insecure_tls,
    totalTimeoutMs: opts.total_timeout_ms,
    followRedirects: opts.follow_redirects,
    signal: opts.signal,
    session: opts.session,
  })
}

// ── Diff builder ──────────────────────────────────────────────────────────────

function buildDiff(baseline: ReplayResponse.Result, exploit: ReplayResponse.Result): Record<string, unknown> {
  const bs = baseline.response
  const ex = exploit.response

  if (!bs || !ex) {
    return {
      comparable: false,
      baseline_error: baseline.error?.message ?? null,
      exploit_error: exploit.error?.message ?? null,
    }
  }

  const baseBody = new TextDecoder("latin1").decode(bs.body)
  const expBody = new TextDecoder("latin1").decode(ex.body)

  return {
    comparable: true,
    status_match: bs.status === ex.status,
    baseline_status: bs.status,
    exploit_status: ex.status,
    body_length_match: bs.body.length === ex.body.length,
    baseline_body_len: bs.body.length,
    exploit_body_len: ex.body.length,
    body_content_match: baseBody === expBody,
    timing_delta_ms: Math.round((exploit.timing.totalMs ?? 0) - (baseline.timing.totalMs ?? 0)),
  }
}

// ── http_replay (structured) ─────────────────────────────────────────────────

const REPLAY_DESC = `Replay a captured request with field-level mutations, sent through the structured (fetch) backend — no shell, so payloads land as request DATA byte-for-byte.

Resolve request_id, apply mutations[] (set/add/remove query & header, set body/method/target, body-merge, body-set-field, body-remove-field, set-cookie, remove-cookie, set-path-param — each value optionally passed through an encode pipeline), then send once (governed: timeout, retry only on transient+idempotent, budget, circuit breaker). Returns FACTS: status, timing, response headers/body preview, error-signature hits, and (if you pass a marker) whether that marker reflected raw vs html-encoded — plus a copy-pasteable curl equivalent for your report. It never decides "vulnerable"; you judge the observations.

Special modes:
- **credential**: Swap auth headers — pass a session credential ID and the engine strips all auth headers from the captured request and injects the credential's headers. Use for cross-credential IDOR testing.
- **unauthenticated**: Strip all auth headers (Cookie, Authorization, etc.) from the request.
- **compare**: Send baseline + exploit in ONE call and get a structured diff (status match, body length, body content, timing delta). Each side independently configures credential/unauthenticated/mutations.
- **sweep**: Test multiple values for one mutation in a single call. Returns an array of results.
- **follow_redirects**: Follow 3xx redirects (default: false — manual redirect for pentest visibility).

Source: usually a captured **request_id** (PRIMARY — carries the real auth, cookies and headers, so prefer it whenever the endpoint was captured). For an endpoint the crawl never captured, pass a constructed **target** {method, url, headers?, body?} instead (FALLBACK) — the same captured-host scope guard applies, so it can reach an un-captured path but not a new host. Give exactly one of request_id / target.

Use for confirm/weaponize instead of building curl in bash. For byte-exact / smuggling / malformed requests use http_replay_raw.`

export const HttpReplayTool = Tool.define("http_replay", {
  description: REPLAY_DESC,
  parameters: z.object({
    request_id: z
      .string()
      .optional()
      .describe(
        "PRIMARY source — ID of a captured request to replay (its real URL, headers, cookies, auth). ALWAYS use this when the endpoint was already captured. Provide EITHER request_id OR target, never both.",
      ),
    target: z
      .object({
        method: z.string().describe("HTTP method, e.g. GET or POST."),
        url: z
          .string()
          .describe(
            "Absolute URL incl. scheme and host, e.g. https://host/api/x?y=1. Host must be one the crawl captured.",
          ),
        headers: z
          .record(z.string(), z.string())
          .optional()
          .describe("Extra request headers (Host is derived from url)."),
        body: z.string().optional().describe("Request body, if any."),
      })
      .optional()
      .describe(
        "FALLBACK source — construct a request from scratch. Use ONLY when the endpoint was NOT captured (e.g. one you inferred by reasoning). NEVER use when a matching captured request_id exists (you would lose the real cookies/headers). mutations/credential/compare/sweep apply to it exactly as to a captured request.",
      ),
    mutations: z
      .array(MUTATION)
      .optional()
      .describe("Ordered field mutations to apply before sending. Omit to replay unchanged."),
    credential: z
      .string()
      .optional()
      .describe(
        "Session credential ID — strips all auth headers from the captured request and injects this credential's headers. Use for cross-credential IDOR testing. Get credential IDs from web_get_session_context.",
      ),
    unauthenticated: z
      .boolean()
      .optional()
      .describe(
        "Strip all auth headers (Cookie, Authorization, x-auth-token, etc.) before sending. Use to test whether endpoints enforce authentication.",
      ),
    compare: z
      .object({
        baseline: COMPARE_SIDE.optional().describe(
          "Baseline request config. Omit to use the captured request with its original auth.",
        ),
        exploit: COMPARE_SIDE.describe("Exploit request config — the modified request to compare against baseline."),
      })
      .optional()
      .describe(
        "Compare mode: sends baseline + exploit and returns both responses with a structured diff. Satisfies the Confirmation Protocol (baseline → exploit → diff) in ONE tool call.",
      ),
    sweep: z
      .object({
        mutation: MUTATION.describe("The mutation to vary — its value is overridden by each sweep value."),
        values: z.array(z.string()).min(1).max(50).describe("Values to test for the mutation."),
      })
      .optional()
      .describe(
        "Sweep mode: test multiple values for one mutation in a single call. Returns an array of {value, status, body_len, ...} for each value.",
      ),
    marker: z
      .string()
      .optional()
      .describe("A unique token you injected via a mutation — reported back as reflected raw / html-encoded / absent."),
    follow_redirects: z
      .boolean()
      .optional()
      .describe("Follow 3xx redirects (default false — manual redirect for pentest visibility)."),
    insecure_tls: z
      .boolean()
      .optional()
      .describe("Accept invalid/self-signed certs (default true — pentest targets often have bad certs)."),
    total_timeout_ms: z
      .number()
      .int()
      .positive()
      .optional()
      .describe("Per-send timeout. Raise above your intended SLEEP for time-based tests."),
  }),
  async execute(params, ctx) {
    const sessionID = Session.root(ctx.sessionID)
    const err = (output: string) => ({ title: "http_replay", output, metadata: {} })

    // Resolve the request source: a captured request_id (PRIMARY) or a constructed
    // target (FALLBACK, for endpoints the crawl never captured). Exactly one.
    const hasRid = !!params.request_id
    const hasTarget = !!params.target
    if (hasRid && hasTarget) return err("Provide either request_id or target, not both.")
    if (!hasRid && !hasTarget) return err("Provide request_id (a captured request) or target (a constructed request).")

    let baseMsg: HttpMessage.Request
    let origin: string
    if (hasRid) {
      const request = Request.get(sessionID).find((r) => r.id === params.request_id)
      if (!request) return err(`Request "${params.request_id}" not found.`)
      if (!request.raw_request) return err(`Request "${params.request_id}" has no raw_request to replay.`)
      const o = originOf(request)
      if (typeof o !== "string") return err(o.error)
      origin = o
      try {
        baseMsg = HttpMessage.parse(request.raw_request)
      } catch (e) {
        return err(`Could not parse request: ${e instanceof Error ? e.message : String(e)}`)
      }
    } else {
      const built = buildFromTarget(params.target!)
      if ("error" in built) return err(built.error)
      baseMsg = built.baseMsg
      origin = built.origin
    }

    // Scope guard applies to BOTH sources — a constructed target must resolve to a
    // host the crawl already captured (it can reach an un-captured PATH, not a new host).
    const originHost = safeURL(origin)?.hostname ?? ""
    if (!inScope(sessionID, originHost)) {
      return {
        title: "http_replay — refused (out of scope)",
        output: `Refusing host "${originHost}": not among this session's captured in-scope hosts.`,
        metadata: {},
      }
    }

    const sendOpts = {
      insecure_tls: params.insecure_tls,
      total_timeout_ms: params.total_timeout_ms,
      follow_redirects: params.follow_redirects,
      signal: ctx.abort,
      // Root session so budget + per-host breaker/limiter are shared across the whole
      // run (every parallel sub-agent), not reset per send. (issue #91)
      session: sessionID,
    }

    // Elicited-response write-back to Vortex (the single signal producer, #15). Feed each elicited
    // response through Vortex's rules + canary so evidence an agent surfaces here (an error page, a
    // path disclosure) is persisted and routed to retest instead of dying in this agent's context; and
    // register `marker` as a Vortex canary so a later captured page that renders it is caught as stored
    // reflection. vortexScanProbeResponse no-ops for a synthetic id (no Vortex tx → no retest FK), so a
    // real row id (captured, or a persisted constructed target #105) is what routes. Best-effort, never
    // throws. Wired for single + compare (the confirm paths); sweep is intentionally not scanned
    // per-value (up to 50 sends on the hot path, and the agent already sees each value's signature).
    const writeBack = (m: HttpMessage.Request, result: ReplayResponse.Result, withMarker: boolean, rid?: string) => {
      const requestId = rid ?? `replay:${originHost}${m.target}`
      try {
        if (withMarker && params.marker) {
          vortexRegisterCanary(sessionID, {
            token: params.marker,
            kind: "reflect",
            requestId,
            field: "(replay-marker)",
            vulnClass: "reflection",
            agent: ctx.agent,
          })
        }
        const parsed = result.response
        if (!parsed) return
        const headers: Record<string, string> = {}
        for (const h of parsed.headers) headers[h.name] = h.value
        vortexScanProbeResponse(sessionID, {
          requestId,
          method: m.method,
          url: origin + m.target,
          status: parsed.status,
          headers,
          body: new TextDecoder("latin1").decode(parsed.body),
        })
      } catch {
        // best-effort — detection must never break the replay path
      }
    }

    // ── Compare mode ──────────────────────────────────────────────────────
    if (params.compare) {
      const { compare } = params

      // Build baseline
      let baselineMsg = baseMsg
      const baseAuth = applyAuthParams(baselineMsg, compare.baseline ?? {})
      if (typeof baseAuth !== "object" || "error" in baseAuth)
        return { title: "http_replay compare", output: (baseAuth as { error: string }).error, metadata: {} }
      baselineMsg = baseAuth
      if (compare.baseline?.mutations)
        baselineMsg = Apply.mutations(baselineMsg, compare.baseline.mutations as Apply.Mutation[])

      // Build exploit
      let exploitMsg = baseMsg
      const expAuth = applyAuthParams(exploitMsg, compare.exploit)
      if (typeof expAuth !== "object" || "error" in expAuth)
        return { title: "http_replay compare", output: (expAuth as { error: string }).error, metadata: {} }
      exploitMsg = expAuth
      if (compare.exploit.mutations)
        exploitMsg = Apply.mutations(exploitMsg, compare.exploit.mutations as Apply.Mutation[])

      const [baselineResult, exploitResult] = await Promise.all([
        sendGoverned(baselineMsg, origin, sendOpts),
        sendGoverned(exploitMsg, origin, sendOpts),
      ])
      // A constructed target confirmed via compare is persisted on the EXPLOIT side so it yields a
      // stored, verifiable id just like a captured request (#105). Baseline is the control — not stored.
      const exploitRid = params.request_id ?? persistConstructed(sessionID, exploitMsg, origin, exploitResult)
      // Marker (the payload) lives on the exploit side; scan both, register once.
      writeBack(baselineMsg, baselineResult, false, params.request_id)
      writeBack(exploitMsg, exploitResult, true, exploitRid)

      const output: Record<string, unknown> = {
        baseline: { ...summarize(baselineResult, params.marker), curl: Apply.toCurl(baselineMsg, origin) },
        exploit: { ...summarize(exploitResult, params.marker), curl: Apply.toCurl(exploitMsg, origin) },
        diff: buildDiff(baselineResult, exploitResult),
      }
      if (exploitRid) output.request_id = exploitRid
      if (exploitRid && exploitResult.response) {
        const bodyText = new TextDecoder("latin1").decode(exploitResult.response.body)
        output.verification_token = Verification.record({
          sessionID: ctx.sessionID,
          requestId: exploitRid,
          responseStatus: exploitResult.response.status,
          bodyPrefix: bodyText.slice(0, 256),
        })
      }

      return {
        title: `http_replay compare ${originHost}`,
        output: JSON.stringify(output, null, 2),
        metadata: {},
      }
    }

    // ── Sweep mode ────────────────────────────────────────────────────────
    if (params.sweep) {
      const { sweep } = params

      // Apply auth + shared mutations to base
      let sharedMsg = baseMsg
      const authResult = applyAuthParams(sharedMsg, params)
      if (typeof authResult !== "object" || "error" in authResult)
        return { title: "http_replay sweep", output: (authResult as { error: string }).error, metadata: {} }
      sharedMsg = authResult
      if (params.mutations) sharedMsg = Apply.mutations(sharedMsg, params.mutations as Apply.Mutation[])

      // Pace the sweep through this run+host's SHARED governors: concurrency follows
      // the AIMD limiter (auto-tunes to the target, coordinated across sub-agents) and
      // the token bucket caps requests/sec. The worker's sendGoverned reuses the same
      // limiter instance, so its send outcomes feed back into the concurrency. (issue #91)
      const gov = governorsFor(sessionID, origin)
      const results = await Batch.run(
        sweep.values,
        async (value) => {
          try {
            const mut = { ...sweep.mutation, value } as Apply.Mutation
            const varMsg = Apply.mutations(sharedMsg, [mut])
            const result = await sendGoverned(varMsg, origin, sendOpts)
            return { value, ...summarize(result, params.marker) }
          } catch (e) {
            return { value, error: e instanceof Error ? e.message : String(e) }
          }
        },
        { concurrency: () => gov.limiter.value, bucket: gov.bucket, signal: ctx.abort },
      )

      return {
        title: `http_replay sweep (${sweep.values.length} values) ${originHost}`,
        output: JSON.stringify(results.filter(Boolean), null, 2),
        metadata: {},
      }
    }

    // ── Single send mode ──────────────────────────────────────────────────
    let msg = baseMsg
    try {
      const authResult = applyAuthParams(msg, params)
      if (typeof authResult !== "object" || "error" in authResult)
        return { title: "http_replay", output: (authResult as { error: string }).error, metadata: {} }
      msg = authResult
      if (params.mutations?.length) msg = Apply.mutations(msg, params.mutations as Apply.Mutation[])
    } catch (e) {
      return {
        title: "http_replay",
        output: `Could not build request: ${e instanceof Error ? e.message : String(e)}`,
        metadata: {},
      }
    }

    const result = await sendGoverned(msg, origin, sendOpts)
    // A constructed target that got a response is persisted so it too yields a stored, verifiable id (#105).
    const rid = params.request_id ?? persistConstructed(sessionID, msg, origin, result)
    writeBack(msg, result, true, rid)

    // Passive liveness suspicion (#76 phase 1): a SINGLE authed replay coming back auth-denied hints the
    // session may have expired. It is NOT proof — authz testing expects 401/403 — so this only nudges the
    // per-credential suspicion counter; the liveness probe confirms (and a live probe means the 401 was a
    // legitimate authz result) before the dispatcher gates anything. Compare mode is intentional
    // cross-identity testing, so it is deliberately NOT hooked.
    if (params.credential && !params.unauthenticated) {
      const st = result.response?.status
      if (st === 401 || st === 403) Liveness.noteAuthFailure(sessionID, params.credential)
    }

    const output: Record<string, unknown> = {
      target: { method: msg.method, origin, request_target: msg.target },
      ...summarize(result, params.marker),
      curl: Apply.toCurl(msg, origin),
    }
    if (rid) output.request_id = rid
    if (rid && result.response) {
      const bodyText = new TextDecoder("latin1").decode(result.response.body)
      output.verification_token = Verification.record({
        sessionID: ctx.sessionID,
        requestId: rid,
        responseStatus: result.response.status,
        bodyPrefix: bodyText.slice(0, 256),
      })
    }
    return { title: `http_replay ${msg.method} ${originHost}`, output: JSON.stringify(output, null, 2), metadata: {} }
  },
})

// ── http_replay_raw (byte-exact) ─────────────────────────────────────────────

const RAW_DESC = `Send an EXACT byte sequence over a raw TCP/TLS socket — no normalization. This is the byte-exact backend for request smuggling / desync, intentionally-malformed messages, duplicate/odd-case headers, and Host-header overrides that http_replay (fetch) would normalize away.

Provide request_id (PRIMARY) to derive host/port/TLS from a captured request; by default it sends that request's raw bytes, or pass raw to send bytes you crafted. For an endpoint the crawl never captured, pass target_url (FALLBACK) together with raw instead. Give exactly one of request_id / target_url. Returns the parsed response (status/headers/body) with timing. Host must be one the crawl already captured.`

export const HttpReplayRawTool = Tool.define("http_replay_raw", {
  description: RAW_DESC,
  parameters: z.object({
    request_id: z
      .string()
      .optional()
      .describe(
        "PRIMARY source — a captured request whose host/port/TLS to connect to (and whose bytes to send unless `raw` is given). Provide EITHER request_id OR target_url, never both.",
      ),
    target_url: z
      .string()
      .optional()
      .describe(
        "FALLBACK — connect to this absolute URL's host/port/TLS instead of a captured request. Use ONLY for an endpoint the crawl never captured; requires `raw` (no captured bytes to fall back on). Host must be one the crawl captured.",
      ),
    raw: z
      .string()
      .optional()
      .describe(
        "Exact raw HTTP request bytes to send. Omit to send the captured request's raw bytes unchanged (required when using target_url).",
      ),
    insecure_tls: z.boolean().optional().describe("Accept invalid/self-signed certs (default true)."),
    total_timeout_ms: z.number().int().positive().optional(),
  }),
  async execute(params, ctx) {
    const sessionID = Session.root(ctx.sessionID)
    const err = (output: string) => ({ title: "http_replay_raw", output, metadata: {} })

    // Source: a captured request_id (PRIMARY) or a constructed target_url (FALLBACK). Exactly one.
    const hasRid = !!params.request_id
    const hasTarget = !!params.target_url
    if (hasRid && hasTarget) return err("Provide either request_id or target_url, not both.")
    if (!hasRid && !hasTarget) return err("Provide request_id or target_url.")

    let url: URL
    let raw: string | undefined
    if (hasRid) {
      const request = Request.get(sessionID).find((r) => r.id === params.request_id)
      if (!request) return err(`Request "${params.request_id}" not found.`)
      const o = originOf(request)
      if (typeof o !== "string") return err(o.error)
      const u = safeURL(o)
      if (!u) return err(`Invalid origin "${o}".`)
      url = u
      raw = params.raw ?? request.raw_request
    } else {
      const u = safeURL(params.target_url!)
      if (!u) return err(`Invalid target_url "${params.target_url}".`)
      url = u
      raw = params.raw
    }

    // Scope guard applies to BOTH sources — a constructed target_url must resolve to
    // a host the crawl already captured.
    if (!inScope(sessionID, url.hostname)) {
      return {
        title: "http_replay_raw — refused (out of scope)",
        output: `Refusing host "${url.hostname}": not among this session's captured in-scope hosts.`,
        metadata: {},
      }
    }

    if (!raw)
      return err(
        hasTarget
          ? "target_url requires raw (the exact bytes to send)."
          : "No raw bytes to send (request has no raw_request and none provided).",
      )

    const useTls = url.protocol === "https:"
    const port = url.port ? Number.parseInt(url.port, 10) : useTls ? 443 : 80

    const result = await BackendSocket.send(new TextEncoder().encode(raw), {
      host: url.hostname,
      port,
      tls: useTls,
      rejectUnauthorized: params.insecure_tls === false,
      totalTimeoutMs: params.total_timeout_ms,
      signal: ctx.abort,
    })

    const output = { target: { host: url.hostname, port, tls: useTls }, ...summarize(result) }
    return {
      title: `http_replay_raw ${url.hostname}:${port}`,
      output: JSON.stringify(output, null, 2),
      metadata: {},
    }
  },
})
