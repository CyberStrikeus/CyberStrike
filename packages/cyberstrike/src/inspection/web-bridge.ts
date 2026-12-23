import { InspectionQueue } from "./queue"
import { InspectionDispatcher } from "./dispatcher"
import { SessionLifecycle } from "./lifecycle"
import { WebInspectionRouter } from "./web-router"
import { TriageRunner } from "./triage"
import { EscalationRunner } from "./escalation"
import { SkillInspectionRunner } from "./skill-inspection"
import { Liveness } from "@/session/web/liveness"
import { ReauthMode } from "@/session/web/reauth"
import { WebCredential } from "@/session/web/web-credential"
import { SessionInvalidation } from "@/session/web/session-invalidation"
import { loginRequestFor } from "@/session/web/vortex-bridge"
import { launchHackbrowser } from "@/tool/hackbrowser-launcher"
import { HBLog } from "@/session/web/hblog"
import { HackbrowserStatus } from "@/session/hackbrowser-status"
import { Bus } from "@/bus"
import { Log } from "@/util/log"
import type { ActivitySource } from "@cyberstrike-io/plugin"

const log = Log.create({ service: "reauth-autopilot" })

// Auto re-auth (#76): the user runs an AGENTIC pipeline — they should not babysit subagents or manually
// trigger re-login. So when a credential is confirmed stale, the SYSTEM opens the refresh-mode browser
// itself; the only human step is completing the actual login (CAPTCHA/2FA can't be driven in code).
// Opt out with CYBERSTRIKE_LIVENESS_AUTO_REAUTH=0 (then web_reauth / the sidebar is the manual path).
const AUTO_REAUTH =
  process.env.CYBERSTRIKE_LIVENESS_AUTO_REAUTH !== "0" && process.env.CYBERSTRIKE_LIVENESS_AUTO_REAUTH !== "false"

let reauthWired = false
function ensureReauthAutopilot(): void {
  if (reauthWired || !AUTO_REAUTH) return
  reauthWired = true
  Bus.subscribe(Liveness.Event.Changed, (e) => {
    if (e.properties.state !== "stale") return
    const sessionID = e.properties.sessionID
    const credentialID = e.properties.credentialID
    // Never renew a SUPERSEDED credential. The session-invalidation detector probes expired credentials
    // (which can flip them to "stale"); that must not trigger a re-auth of an already-replaced session.
    if (WebCredential.getById(credentialID)?.status === "expired") return
    // Only auto-open for a session that actually ran a hackbrowser (there's a browser context to
    // refresh). Absent in unit tests / synthetic staleness → never spawns a real browser there.
    if (!HackbrowserStatus.get(sessionID)) return
    // Already re-authenticating this session → the browser is open; don't spawn a second one.
    if (ReauthMode.isActive(sessionID)) return
    const login = loginRequestFor(sessionID, credentialID)
    if (!login) {
      HBLog.record(sessionID, "server", "auto-reauth-skip", { reason: "no captured login request", credentialID })
      log.warn("stale credential but no login request to reopen — manual web_reauth needed", { sessionID, credentialID })
      return
    }
    const target =
      login.pageUrl ??
      (() => {
        try {
          return new URL(login.url).origin
        } catch {
          return login.url
        }
      })()
    HBLog.record(sessionID, "server", "auto-reauth", { credentialID, target })
    log.info("stale credential — auto-opening refresh browser for re-login", { sessionID, credentialID, target })
    void launchHackbrowser({ target, sessionID, credentials: [credentialID], refresh: true }).catch((err) =>
      HBLog.record(sessionID, "server", "auto-reauth-failed", { credentialID, err: String(err) }),
    )
  })
  // Broken session invalidation (#76 / CWE-613): once a renewal captures a fresh session, re-check the
  // now-expired credential — if its OLD session is still accepted, the app didn't invalidate it → finding.
  Bus.subscribe(ReauthMode.Event.Renewed, (e) => {
    void SessionInvalidation.check(e.properties.sessionID, e.properties.expired).catch((err) =>
      log.warn("session-invalidation check failed", { sessionID: e.properties.sessionID, err: String(err) }),
    )
  })
}

interface Inst {
  queue: InspectionQueue
  dispatcher: InspectionDispatcher
  skill: SkillInspectionRunner
  lifecycle: SessionLifecycle
  triage: TriageRunner
  escalation: EscalationRunner
  started: boolean
}
const instances = new Map<string, Inst>()

// Skill-driven dispatch (#94) migration switch. When set, ingest-settle drives the per-category skill
// floor (SkillInspectionRunner) INSTEAD of the signal-fed queue dispatcher; everything downstream
// (triage, escalation, lifecycle) is unchanged. Temporary scaffolding: #8 removes the signal path and
// makes this the only one. Default OFF so the current behavior is untouched until a live test validates.
const SKILL_DISPATCH = process.env.CYBERSTRIKE_SKILL_DISPATCH === "1" || process.env.CYBERSTRIKE_SKILL_DISPATCH === "true"

// Get-or-create the per-session instance WITHOUT starting the dispatcher/lifecycle. The queue is safe
// to flag + read from here; nothing dispatches. Used by the WebInspect facade so a flag stays passive
// (parity with the old WebRetest.flag) — dispatch only runs once the ingest bootstrap calls
// ensureWebInspection().
export function getWebInspection(sessionID: string): Inst {
  const existing = instances.get(sessionID)
  if (existing) return existing
  // When an endpoint is examined (dispatcher finished its specialists — vuln or not), advance that
  // endpoint's still-"new" Vortex signals to "reviewed" so examination is recorded on the signal.
  // Dynamic import keeps the dependency one-way (vortex-bridge → web-inspect → here would otherwise
  // cycle); the hook runs at examination time, not module load.
  const queue = new InspectionQueue(sessionID, "web", (keyHash) => {
    void import("../session/web/vortex-bridge")
      .then((m) => m.vortexTriageByKeyHash(sessionID, keyHash, "reviewed"))
      .catch(() => {})
  })
  const router = new WebInspectionRouter()
  const dispatcher = new InspectionDispatcher(queue, router)
  const skill = new SkillInspectionRunner(sessionID)
  const lifecycle = new SessionLifecycle(sessionID, "web", queue)
  const triage = new TriageRunner(sessionID)
  const escalation = new EscalationRunner(sessionID)
  const inst: Inst = { queue, dispatcher, skill, lifecycle, triage, escalation, started: false }
  instances.set(sessionID, inst)
  return inst
}

// Production bootstrap: create + START the dispatcher (consumes the queue → spawns specialists) and the
// lifecycle (phase → …→ complete). Idempotent. Called once per session on the real ingest path.
export function ensureWebInspection(sessionID: string): Inst {
  const inst = getWebInspection(sessionID)
  if (!inst.started) {
    if (SKILL_DISPATCH) {
      // Skill-driven: the runner is woken on ingest-settle (SkillInspectionRunner.wake); no queue drain
      // loop to start. The signal queue is left idle (nothing flags into dispatch).
      SkillInspectionRunner.register(inst.skill)
    } else {
      InspectionDispatcher.register(inst.dispatcher)
      InspectionDispatcher.start()
    }
    // Credential-freshness gate (#76 phase 1): activate the WebCredential.Updated subscription that
    // clears a stale mark on re-auth, so the dispatcher's liveness gate releases when the session is
    // refreshed. Idempotent (Instance-scoped).
    Liveness.start()
    // Active heartbeat (#76 phase 3): proactively re-probe this session's authed credentials on an
    // interval, so an expiry during a quiet period is caught too (not only via a passive 401).
    Liveness.startHeartbeat()
    Liveness.registerHeartbeat(sessionID)
    // Auto re-auth (#76): on confirmed stale, the system opens the refresh browser itself — no user
    // babysitting. Process-wide subscription, idempotent.
    ensureReauthAutopilot()
    // Specialist-in-flight source: while the dispatcher is draining the queue it is running spawned
    // WSTG child-sessions, so the lifecycle must not settle to "complete" yet. Registered here (not the
    // ingest bootstrap) so it is always present whenever inspection is actually started (#19).
    // The active specialist driver — skill-floor runner or signal queue dispatcher. Both expose `active`
    // (lifecycle waits on it) and `onDrain` (kick triage + escalation when the pass finishes).
    const driver = SKILL_DISPATCH ? inst.skill : inst.dispatcher
    inst.lifecycle.addSource({ name: "specialist", isActive: () => driver.active })
    // Auto-triage (#41): when the pass drains, finalize draft findings; keep the lifecycle out of
    // "complete" while a triage pass is in flight, so "complete" means scanned AND triaged.
    // Escalation (#84): a drain is also the moment to run a hunt pass over the complete finding set —
    // findings also auto-trigger the hunter as they arrive (Vulnerability.Event.Updated), this is the
    // final sweep. The lifecycle waits for an in-flight hunt before "complete".
    driver.onDrain = () => {
      inst.triage.wake()
      inst.escalation.wake()
    }
    inst.lifecycle.addSource({ name: "triage", isActive: () => inst.triage.active })
    EscalationRunner.register(inst.escalation)
    EscalationRunner.start()
    inst.lifecycle.addSource({ name: "escalation", isActive: () => inst.escalation.active })
    inst.lifecycle.start()
    inst.started = true
  }
  return inst
}

// Non-creating accessor: returns the instance ONLY if inspection was actually bootstrapped for this
// session (an active assessment). Used by the idle watchdog so a plain chat session's idle never spins
// up — or gets mistaken for — an assessment. `export type` so callers can hold the shape.
export type WebInspection = Inst
export function peekWebInspection(sessionID: string): Inst | undefined {
  return instances.get(sessionID)
}

export function addWebActivitySource(sessionID: string, source: ActivitySource): void {
  const inst = instances.get(sessionID)
  if (inst) inst.lifecycle.addSource(source)
}

export function removeWebActivitySource(sessionID: string, name: string): void {
  const inst = instances.get(sessionID)
  if (inst) inst.lifecycle.removeSource(name)
}

export function destroyWebInspection(sessionID: string): void {
  const inst = instances.get(sessionID)
  if (!inst) return
  inst.lifecycle.stop()
  InspectionDispatcher.unregister(sessionID, "web")
  SkillInspectionRunner.unregister(sessionID)
  EscalationRunner.unregister(sessionID)
  instances.delete(sessionID)
}
