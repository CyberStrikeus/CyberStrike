// web_session_status — a specialist reports whether the web session it is testing under is still valid
// (#76). This is the fast, explicit path: a "working: false" report runs the liveness check immediately
// (no passive-401 threshold wait), so a subagent that notices it was logged out triggers the pause +
// auto re-auth right away instead of burning its run against a dead session.

import z from "zod"
import { Tool } from "./tool"
import { Session } from "../session"
import { Liveness } from "../session/web/liveness"
import { WebCredential } from "../session/web/web-credential"

const DESCRIPTION = `Report whether the authenticated web session you are testing under is still valid.

Call this:
- with \`working: false\` the moment your AUTHENTICATED requests start failing (401 / 403-everywhere / redirect to login) — it re-checks the session immediately and, if confirmed expired, pauses dispatch and starts re-authentication. Do NOT keep testing against a dead session.
- with \`working: true\` when you finish and your authed requests were succeeding — confirms the session is healthy.

Omit \`credential\` to report the session's active authenticated credential.`

export const WebSessionStatusTool = Tool.define("web_session_status", {
  description: DESCRIPTION,
  parameters: z.object({
    working: z
      .boolean()
      .describe("true = your authenticated requests succeeded (session valid); false = you were logged out / got 401 on authed requests."),
    credential: z
      .string()
      .optional()
      .describe("Credential ID you tested under. Omit to use the session's active authenticated credential."),
  }),
  async execute(args, ctx) {
    const sessionID = Session.root(ctx.sessionID)
    const credentialID =
      args.credential ??
      WebCredential.get(sessionID).find(
        (c) =>
          c.status === "active" &&
          c.label.trim().toLowerCase() !== "anonymous" &&
          WebCredential.anyAuth(c.authByHost),
      )?.id
    if (!credentialID) {
      return { title: "web_session_status", output: "No authenticated credential to report on.", metadata: {} }
    }
    Liveness.report(sessionID, credentialID, args.working)
    return {
      title: "web_session_status",
      output: args.working
        ? "Noted: session reported valid."
        : "Noted: session reported failing — re-checking now. If expired, dispatch pauses and re-auth starts.",
      metadata: {},
    }
  },
})
