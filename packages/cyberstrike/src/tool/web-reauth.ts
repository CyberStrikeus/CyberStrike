// web_reauth — re-authenticate a stale web credential WITHOUT restarting the assessment (#76 phase 2).
//
// When the liveness gate pauses the run because a credential's session expired, the orchestrator calls
// this to reopen a browser at the app's login page for that role. The user logs in again (completing any
// CAPTCHA / 2FA / SSO challenge themselves — those are not driven in code). The captured login traffic
// ONLY refreshes the credential's auth (refresh mode: not fed to Vortex/inspection), so the paused
// queue resumes where it stopped instead of re-crawling from scratch.

import z from "zod"
import { Tool } from "./tool"
import { Session } from "../session"
import { Liveness } from "../session/web/liveness"
import { WebCredential } from "../session/web/web-credential"
import { loginRequestFor } from "../session/web/vortex-bridge"
import { launchHackbrowser } from "./hackbrowser-launcher"

const DESCRIPTION = `Re-authenticate a web credential whose session has expired mid-assessment, to resume a run the liveness gate paused.

Opens a browser (visible) at the application's login page for the stale role. The USER logs in again — if a CAPTCHA / 2FA / SSO challenge appears, they complete it (challenges are never driven in code). Capturing the re-login ONLY refreshes the credential's auth; it does NOT re-crawl or restart the assessment, so the paused inspection queue resumes automatically once the session is fresh.

Call this when a credential is reported stale (the web run paused). Omit \`credential\` to re-auth the session's stale credential automatically. Requires a human present to complete the login.`

export const WebReauthTool = Tool.define("web_reauth", {
  description: DESCRIPTION,
  parameters: z.object({
    credential: z
      .string()
      .optional()
      .describe(
        "Credential ID to re-authenticate. Omit to use the session's currently-stale credential (reported by the liveness gate).",
      ),
  }),
  async execute(args, ctx) {
    const sessionID = Session.root(ctx.sessionID)
    const credentialID = args.credential ?? Liveness.staleCredentials(sessionID)[0]
    if (!credentialID) {
      return {
        title: "web_reauth",
        output: "No stale credential to re-authenticate — the session is not currently flagged as expired.",
        metadata: {},
      }
    }
    const cred = WebCredential.getById(credentialID)
    if (!cred || cred.session_id !== sessionID) {
      return { title: "web_reauth", output: `Credential "${credentialID}" not found in this session.`, metadata: {} }
    }

    const login = loginRequestFor(sessionID, credentialID)
    if (!login) {
      return {
        title: "web_reauth",
        output: `No login request was captured for "${cred.label}", so re-auth has no login page to reopen. Re-run /hackbrowser for this role to capture a fresh login.`,
        metadata: {},
      }
    }
    // Reopen at the login FORM page when known, else the app origin so the user can navigate to login.
    const target = login.pageUrl ?? (() => {
      try {
        return new URL(login.url).origin
      } catch {
        return login.url
      }
    })()

    await ctx.ask({ permission: "hackbrowser", patterns: [target], always: [target], metadata: { credential: credentialID } })

    await launchHackbrowser({
      target,
      sessionID,
      credentials: [credentialID],
      refresh: true,
    })

    return {
      title: `web_reauth ${cred.label}`,
      output: [
        `Re-auth browser opened at ${target} for role "${cred.label}".`,
        `Log in again to refresh the expired session (complete any CAPTCHA / 2FA yourself).`,
        `This only refreshes the credential — the paused assessment resumes automatically; it does NOT restart.`,
        `Use /hackbrowser-stop to close the browser when the login is done.`,
      ].join("\n"),
      metadata: {},
    }
  },
})
