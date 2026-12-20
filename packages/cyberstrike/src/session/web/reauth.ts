import { Log } from "@/util/log"
import { WebCredential } from "./web-credential"

const log = Log.create({ service: "web-reauth" })

// Re-auth (refresh) mode for a stale credential (issue #76, phase 2).
//
// When a credential's session expires mid-run, the fix is to re-authenticate and REFRESH the existing
// credential's auth — not to re-crawl. But a credentialed hackbrowser login captures traffic, and that
// traffic normally flows into Vortex + the inspection pipeline, which would restart the whole
// assessment (the "pressing record re-runs everything" problem the user hit). So while a session is in
// refresh mode, an ingested request ONLY updates the credential's auth (captureAuthFromRaw) and is NOT
// fed to Vortex/inspection. captureAuthFromRaw fires WebCredential.Updated, which clears the liveness
// stale mark and releases the dispatch gate — so the EXISTING queue resumes where it paused, rather
// than starting over.
export namespace ReauthMode {
  // sessionID → the credential being refreshed. Presence = refresh mode is active for that session.
  const active = new Map<string, string>()

  export function begin(sessionID: string, credentialID: string): void {
    active.set(sessionID, credentialID)
    log.info("re-auth refresh mode started", { sessionID, credentialID })
  }

  export function isActive(sessionID: string): boolean {
    return active.has(sessionID)
  }

  export function credential(sessionID: string): string | undefined {
    return active.get(sessionID)
  }

  export function end(sessionID: string): void {
    if (active.delete(sessionID)) log.info("re-auth refresh mode ended", { sessionID })
  }

  // Ingest hook. Returns true when it consumed the ingest as an auth-only refresh (the caller then
  // returns early, never touching Vortex/inspection). Returns false when the session is not refreshing,
  // so normal ingest proceeds. Never throws — a refresh-capture failure must not drop the request path.
  export function handleIngest(
    sessionID: string,
    credentialID: string | undefined,
    rawRequest: string | undefined,
  ): boolean {
    if (!isActive(sessionID)) return false
    if (credentialID && rawRequest) {
      try {
        WebCredential.captureAuthFromRaw({ sessionID, credentialID, rawRequest })
      } catch (err) {
        log.warn("re-auth capture failed", { sessionID, credentialID, err: String(err) })
      }
    }
    return true
  }
}
