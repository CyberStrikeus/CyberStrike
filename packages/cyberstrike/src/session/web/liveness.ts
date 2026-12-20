import z from "zod"
import { Bus } from "@/bus"
import { BusEvent } from "@/bus/bus-event"
import { Instance } from "@/project/instance"
import { Log } from "@/util/log"
import { HttpMessage } from "../../replay/message"
import { Mutate } from "../../replay/mutate"
import { governedSend } from "../../replay/govern"
import { WebCredential } from "./web-credential"
import { livenessProbeFor } from "./vortex-bridge"
import { ReauthMode } from "./reauth"

const log = Log.create({ service: "web-liveness" })

// Session-freshness tracking for web credentials (issue #76, phase 1).
//
// During a web agentic run the authenticated session can expire / log out mid-pipeline. The
// dispatcher keeps feeding WSTG specialists, so they test against a DEAD session and produce garbage.
// A subagent seeing 401/403 does NOT imply expiry — authz/IDOR testing sends unauthorized requests
// and EXPECTS 401/403. The reliable discriminator is credential-wide: an endpoint that was 200 under
// this identity now 401s / redirects to login. That is what the liveness PROBE confirms (NOT the
// Vortex injection canary — a different concept). This module: counts auth-failure suspicion, confirms
// via a probe replay, and exposes a staleness gate the dispatcher consults before dispatching.
//
// Phase 1 is detection + gate only (no auto re-auth). A confirmed-stale credential HOLDS dispatch
// until a human re-authenticates; that refresh fires WebCredential.Event.Updated, which clears the
// stale mark here and releases the gate.
export namespace Liveness {
  export type State = "live" | "stale" | "unknown"

  // After this many auth-failures for a credential, run the (debounced) confirmation probe.
  const THRESHOLD = Math.max(1, Number(process.env.CYBERSTRIKE_LIVENESS_SUSPICION_THRESHOLD) || 3)
  // Don't re-probe a credential more often than this — bounds probe traffic under an authz-403 storm.
  const COOLDOWN_MS = Math.max(0, Number(process.env.CYBERSTRIKE_LIVENESS_COOLDOWN_MS) || 15_000)
  const PROBE_TIMEOUT_MS = Math.max(1_000, Number(process.env.CYBERSTRIKE_LIVENESS_PROBE_TIMEOUT_MS) || 15_000)
  // Active heartbeat: proactively re-check each authed credential every interval, so an expiry during a
  // QUIET period (no subagent traffic — e.g. idle between phases) is caught too, not only via a passive
  // 401. Conservative by default (60s) and opt-out with 0. Tunable via env.
  const HEARTBEAT_INTERVAL_MS = Math.max(0, Number(process.env.CYBERSTRIKE_LIVENESS_HEARTBEAT_MS ?? 60_000))

  interface Entry {
    state: State
    suspicion: number
    lastCheck: number
    checking: boolean
  }

  const entries = new Map<string, Entry>()
  const keyOf = (sessionID: string, credentialID: string) => `${sessionID}:${credentialID}`

  function entry(sessionID: string, credentialID: string): Entry {
    const k = keyOf(sessionID, credentialID)
    let e = entries.get(k)
    if (!e) {
      e = { state: "unknown", suspicion: 0, lastCheck: 0, checking: false }
      entries.set(k, e)
    }
    return e
  }

  export const Event = {
    Changed: BusEvent.define(
      "web_liveness.changed",
      z.object({
        sessionID: z.string(),
        credentialID: z.string(),
        state: z.enum(["live", "stale", "unknown"]),
      }),
    ),
  }

  function set(sessionID: string, credentialID: string, e: Entry, next: State): void {
    if (e.state === next) return
    e.state = next
    Bus.publish(Event.Changed, { sessionID, credentialID, state: next })
    log.info("liveness state changed", { sessionID, credentialID, state: next })
  }

  // Passive suspicion: called from http_replay when an authed replay for this credential comes back
  // auth-denied. A single call does nothing; crossing THRESHOLD (and past the cooldown) triggers one
  // confirmation probe. The probe is the de-noiser — if it says "live", the 401s were legitimate authz
  // results and nothing is gated.
  export function noteAuthFailure(sessionID: string, credentialID: string): void {
    const e = entry(sessionID, credentialID)
    e.suspicion++
    if (e.suspicion >= THRESHOLD && !e.checking && Date.now() - e.lastCheck >= COOLDOWN_MS) {
      void confirm(sessionID, credentialID).catch((err) =>
        log.warn("liveness confirm failed", { sessionID, credentialID, err: String(err) }),
      )
    }
  }

  // A specialist's EXPLICIT report about the session it is testing under — a faster, stronger path than
  // the passive 401 counter. `working=false` (the subagent observed it was logged out / its authed
  // requests fail) runs the confirmation probe immediately, no threshold wait. `working=true` (it
  // completed real authed work) marks the credential live and clears suspicion. The probe still has the
  // final say on a false report: a "working=false" that the probe can't confirm stays non-stale.
  export function report(sessionID: string, credentialID: string, working: boolean): void {
    const e = entry(sessionID, credentialID)
    if (working) {
      e.suspicion = 0
      set(sessionID, credentialID, e, "live")
      return
    }
    void confirm(sessionID, credentialID).catch((err) =>
      log.warn("liveness report confirm failed", { sessionID, credentialID, err: String(err) }),
    )
  }

  // Replay the credential's liveness probe with its CURRENT auth and classify the result.
  // Fail-open: no probe available, a send error, or an ambiguous status (other 4xx / 5xx) leaves the
  // state as-is / "unknown" and never gates — only a clear auth signal (401/403) or a redirect flips to
  // "stale".
  export async function confirm(sessionID: string, credentialID: string): Promise<State> {
    const e = entry(sessionID, credentialID)
    if (e.checking) return e.state
    e.checking = true
    try {
      const probe = livenessProbeFor(sessionID, credentialID)
      if (!probe) {
        set(sessionID, credentialID, e, "unknown")
        return e.state
      }
      const status = await sendProbe(sessionID, credentialID, probe.url)
      e.lastCheck = Date.now()
      e.suspicion = 0
      if (status === undefined) return e.state // send error → fail-open, keep prior state
      if (status >= 200 && status < 300) set(sessionID, credentialID, e, "live")
      else if (status === 401 || status === 403 || (status >= 300 && status < 400))
        set(sessionID, credentialID, e, "stale")
      // else (other 4xx / 5xx): ambiguous server/endpoint issue, not a credential signal → no change.
      return e.state
    } finally {
      e.checking = false
    }
  }

  async function sendProbe(sessionID: string, credentialID: string, rawUrl: string): Promise<number | undefined> {
    let url: URL
    try {
      url = new URL(rawUrl)
    } catch {
      return undefined
    }
    const origin = `${url.protocol}//${url.host}`
    let msg: HttpMessage.Request = {
      method: "GET",
      target: (url.pathname || "/") + url.search,
      version: "HTTP/1.1",
      headers: [{ name: "Host", value: url.host }],
      body: new Uint8Array(0),
    }
    // Apply the credential's auth for THIS host only (per-origin, same rule as replay's applyCredential).
    const cred = WebCredential.getById(credentialID)
    if (cred) {
      const auth = WebCredential.authForHost(cred.authByHost, url.host.toLowerCase())
      for (const [name, value] of Object.entries(auth)) msg = Mutate.setHeader(msg, name, value)
    }
    try {
      const res = await governedSend(msg, origin, {
        session: sessionID,
        totalTimeoutMs: PROBE_TIMEOUT_MS,
        followRedirects: false,
      })
      return res.response?.status
    } catch (err) {
      log.warn("liveness probe send failed", { sessionID, credentialID, err: String(err) })
      return undefined
    }
  }

  export function stateOf(sessionID: string, credentialID: string): State {
    return entry(sessionID, credentialID).state
  }

  export function isStale(sessionID: string, credentialID: string): boolean {
    return entries.get(keyOf(sessionID, credentialID))?.state === "stale"
  }

  // Dispatch gate: is any AUTHENTICATED (non-anonymous, has replayable auth) credential of this session
  // confirmed stale? When true, the dispatcher holds new authed work until a re-auth refreshes it.
  export function anyStale(sessionID: string): boolean {
    return staleCredentials(sessionID).length > 0
  }

  // The authenticated credentials of this session currently confirmed stale (ids). Used by web_reauth to
  // pick which credential to re-login when the caller doesn't name one.
  export function staleCredentials(sessionID: string): string[] {
    const out: string[] = []
    for (const c of WebCredential.get(sessionID)) {
      if (c.status === "expired") continue // a superseded credential is kept for testing, never gates
      if (c.label.trim().toLowerCase() === "anonymous") continue
      if (!WebCredential.anyAuth(c.authByHost)) continue
      if (entries.get(keyOf(sessionID, c.id))?.state === "stale") out.push(c.id)
    }
    return out
  }

  // ── Active heartbeat ──────────────────────────────────────────────────────

  // Sessions whose web run is active — the heartbeat driver probes these.
  const beating = new Set<string>()

  export function registerHeartbeat(sessionID: string): void {
    beating.add(sessionID)
  }

  export function unregisterHeartbeat(sessionID: string): void {
    beating.delete(sessionID)
  }

  // Probe each authed credential of a session that is DUE (not checked within the heartbeat interval).
  // Skipped entirely while the session is re-authenticating (the credential is mid-refresh). Confirm's
  // own fail-open rules apply, so a transient probe error never flips a credential to stale.
  export async function heartbeat(sessionID: string): Promise<void> {
    if (ReauthMode.isActive(sessionID)) return
    for (const c of WebCredential.get(sessionID)) {
      if (c.status === "expired") continue // don't heartbeat superseded credentials
      if (c.label.trim().toLowerCase() === "anonymous") continue
      if (!WebCredential.anyAuth(c.authByHost)) continue
      const e = entry(sessionID, c.id)
      if (e.checking) continue
      if (HEARTBEAT_INTERVAL_MS > 0 && Date.now() - e.lastCheck < HEARTBEAT_INTERVAL_MS) continue
      await confirm(sessionID, c.id)
    }
  }

  // One process-wide interval drives the heartbeat for every registered session. Unref'd so it never
  // keeps the process alive; idempotent per Instance. A no-op when the interval is disabled (0).
  const driver = Instance.state(() => {
    if (HEARTBEAT_INTERVAL_MS <= 0) return {}
    const timer = setInterval(() => {
      for (const s of beating) void heartbeat(s).catch(() => {})
    }, HEARTBEAT_INTERVAL_MS)
    if (timer && typeof (timer as { unref?: () => void }).unref === "function") (timer as { unref: () => void }).unref()
    return {}
  })

  export function startHeartbeat(): void {
    driver()
  }

  // Drop a session's liveness state (called when its Vortex store / session is torn down).
  export function drop(sessionID: string): void {
    unregisterHeartbeat(sessionID)
    const prefix = `${sessionID}:`
    for (const k of [...entries.keys()]) if (k.startsWith(prefix)) entries.delete(k)
  }

  // A human re-auth refreshes the credential's auth → WebCredential.Event.Updated fires. Clear any
  // stale mark so the dispatch gate releases; the next suspicion/probe re-establishes "live".
  const subscription = Instance.state(() => {
    Bus.subscribe(WebCredential.Event.Updated, (ev) => {
      for (const c of ev.properties.credentials) {
        const e = entries.get(keyOf(ev.properties.sessionID, c.id))
        if (e && e.state === "stale") {
          e.suspicion = 0
          set(ev.properties.sessionID, c.id, e, "unknown")
        }
      }
    })
    return {}
  })

  export function start(): void {
    subscription()
  }

  // Test-only: reset in-memory state between cases.
  export function reset(): void {
    entries.clear()
  }
}
