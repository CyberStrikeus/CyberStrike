import { Log } from "@/util/log"
import { Vulnerability } from "../vulnerability"
import { Liveness } from "./liveness"
import { WebCredential } from "./web-credential"

const log = Log.create({ service: "session-invalidation" })

// Broken session invalidation detector (#76 / CWE-613).
//
// After a re-auth RENEWS a role's session, the OLD credential is kept (expired). A correctly-behaved
// app invalidates the old session on re-authentication; if it does NOT, the expired session token is
// STILL accepted — a real session-management weakness. We re-check the old credential by replaying its
// liveness probe with its OWN (old) auth: if that still authenticates ("live"), the old session was not
// invalidated and we raise a finding.
export namespace SessionInvalidation {
  // Returns true when a finding was raised. Safe to call on any credential — it no-ops unless the
  // credential is an expired one that still carries auth.
  export async function check(sessionID: string, expiredCredentialID: string): Promise<boolean> {
    const cred = WebCredential.getById(expiredCredentialID)
    if (!cred || cred.session_id !== sessionID) return false
    if (cred.status !== "expired") return false
    if (!WebCredential.anyAuth(cred.authByHost)) return false

    // confirm() replays the probe with the credential's own auth: "live" ⟹ the old session still works.
    const stillValid = (await Liveness.confirm(sessionID, expiredCredentialID)) === "live"
    if (!stillValid) return false

    log.warn("expired session still accepted after re-auth — raising session-invalidation finding", {
      sessionID,
      credentialID: expiredCredentialID,
      role: cred.label,
    })
    Vulnerability.add({
      sessionID,
      data: {
        severity: "medium",
        title: `Session not invalidated after re-authentication (role: ${cred.label})`,
        description:
          `After re-authenticating the "${cred.label}" role, the PREVIOUS session token was replayed and ` +
          `still returned an authenticated response. The application did not invalidate the old session on ` +
          `re-login, so a captured/stolen session remains usable after the user logs in again.`,
        cwe_id: "CWE-613",
        recommendation:
          "Invalidate and rotate the server-side session on every authentication; ensure old session " +
          "identifiers are rejected after a new login (and on logout / password change).",
        source_agent: "session-liveness",
      },
    })
    return true
  }
}
