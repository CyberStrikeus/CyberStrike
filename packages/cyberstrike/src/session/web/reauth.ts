import z from "zod"
import { Bus } from "@/bus"
import { BusEvent } from "@/bus/bus-event"
import { Log } from "@/util/log"
import { WebCredential } from "./web-credential"

const log = Log.create({ service: "web-reauth" })

// Re-auth (refresh) mode for a stale credential (issue #76).
//
// When a credential's session expires mid-run, we RENEW: a fresh credential is minted for the same role
// (WebCredential.renew — the old one is kept, marked expired, so subagents can still test it) and the
// re-auth browser captures the new login into THAT fresh credential. Two concerns are tracked
// separately:
//
//   - `active`  (ingest suppression): while set, an ingested request ONLY refreshes the fresh
//     credential's auth and is NOT fed to Vortex/inspection — otherwise the re-login traffic would
//     restart the whole assessment (the "pressing record re-runs everything" problem). Stays until the
//     browser is closed (stopHackbrowser → end).
//   - `pending` (dispatch gate): the renewal has not yet captured usable auth. The dispatcher holds
//     while pending; it clears the instant the fresh credential gains auth, so the paused queue resumes
//     as soon as the user has logged in — without waiting for them to close the browser.
export namespace ReauthMode {
  const active = new Map<string, string>() // sessionID → the fresh credential being captured into
  const pending = new Set<string>() // sessionID → renewal not yet captured (gate hold)
  const renewedFrom = new Map<string, string>() // sessionID → the expired credential this renewal replaced

  export const Event = {
    // Fired once a renewal has captured usable auth into the fresh credential. Carries the now-expired
    // credential so a subscriber can check whether its old session is STILL accepted (CWE-613).
    Renewed: BusEvent.define(
      "web_reauth.renewed",
      z.object({ sessionID: z.string(), expired: z.string(), fresh: z.string() }),
    ),
  }

  // Mint a fresh credential for the stale one's role and enter refresh mode targeting it. Returns the
  // NEW credential id (what the re-auth browser must capture into), or undefined if the stale credential
  // is unknown.
  export function prepare(sessionID: string, staleCredentialID: string): string | undefined {
    const fresh = WebCredential.renew({ sessionID, from: staleCredentialID })
    if (!fresh) return undefined
    active.set(sessionID, fresh.id)
    pending.add(sessionID)
    renewedFrom.set(sessionID, staleCredentialID)
    log.info("re-auth: renewed credential, refresh mode started", {
      sessionID,
      from: staleCredentialID,
      fresh: fresh.id,
    })
    return fresh.id
  }

  // Lower-level entry (kept for a caller that already minted/chose the credential to capture into).
  export function begin(sessionID: string, credentialID: string): void {
    active.set(sessionID, credentialID)
    pending.add(sessionID)
    log.info("re-auth refresh mode started", { sessionID, credentialID })
  }

  export function isActive(sessionID: string): boolean {
    return active.has(sessionID)
  }

  // Gate hold: a renewal is underway and fresh auth is not captured yet.
  export function isPending(sessionID: string): boolean {
    return pending.has(sessionID)
  }

  export function credential(sessionID: string): string | undefined {
    return active.get(sessionID)
  }

  export function end(sessionID: string): void {
    const had = active.delete(sessionID)
    pending.delete(sessionID)
    renewedFrom.delete(sessionID)
    if (had) log.info("re-auth refresh mode ended", { sessionID })
  }

  // Ingest hook. Returns true when it consumed the ingest as an auth-only refresh (the caller then
  // returns early, never touching Vortex/inspection). Once the fresh credential gains usable auth the
  // renewal is "captured": the gate (pending) clears so dispatch resumes, while ingest stays suppressed
  // (active) until the browser is closed. Never throws.
  export function handleIngest(
    sessionID: string,
    credentialID: string | undefined,
    rawRequest: string | undefined,
  ): boolean {
    if (!isActive(sessionID)) return false
    if (credentialID && rawRequest) {
      try {
        WebCredential.captureAuthFromRaw({ sessionID, credentialID, rawRequest })
        if (credentialID === active.get(sessionID) && pending.has(sessionID)) {
          const cred = WebCredential.getById(credentialID)
          if (cred && WebCredential.anyAuth(cred.authByHost)) {
            pending.delete(sessionID)
            log.info("re-auth: fresh session captured — releasing dispatch gate", { sessionID, credentialID })
            const expired = renewedFrom.get(sessionID)
            if (expired) Bus.publish(Event.Renewed, { sessionID, expired, fresh: credentialID })
          }
        }
      } catch (err) {
        log.warn("re-auth capture failed", { sessionID, credentialID, err: String(err) })
      }
    }
    return true
  }
}
