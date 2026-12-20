import { describe, expect, test, afterAll } from "bun:test"
import { SessionInvalidation } from "../../../src/session/web/session-invalidation"
import { Liveness } from "../../../src/session/web/liveness"
import { WebCredential } from "../../../src/session/web/web-credential"
import { WebRole } from "../../../src/session/web/web-role"
import { ingestBrowserTransaction, dropSession } from "../../../src/session/web/vortex-bridge"
import { Vulnerability } from "../../../src/session/vulnerability"
import { Session } from "../../../src/session"
import { Instance } from "../../../src/project/instance"
import { tmpdir } from "../../fixture/fixture"

// Local app: /me is authed. `oldAccepted` models whether the app still honours the OLD session token.
const srv = { oldAccepted: true }
const server = Bun.serve({
  port: 0,
  fetch(req) {
    if (new URL(req.url).pathname === "/me") {
      const cookie = req.headers.get("cookie") ?? ""
      if (!srv.oldAccepted || !cookie.includes("sid=OLD")) return new Response("expired", { status: 401 })
      return new Response("ok", { status: 200 })
    }
    return new Response("ok", { status: 200 })
  },
})
const base = `http://127.0.0.1:${server.port}`
const host = `127.0.0.1:${server.port}`
afterAll(() => server.stop(true))

async function withSession(fn: (sid: string) => Promise<void>) {
  await using dir = await tmpdir({ git: true })
  await Instance.provide({
    directory: dir.path,
    fn: async () => {
      Liveness.reset()
      const sid = (await Session.create({})).id
      try {
        await fn(sid)
      } finally {
        dropSession(sid)
      }
    },
  })
}

// Build an expired credential (renewed away) that still carries its old auth + has a probe endpoint.
function expiredCred(sid: string) {
  const role = WebRole.add({ sessionID: sid, name: "Admin", level: 3, discoveredFrom: "user" })
  const v1 = WebCredential.add({ sessionID: sid, label: "admin", headers: { Cookie: "sid=OLD" }, roleID: role.id })
  ingestBrowserTransaction({ sessionID: sid, requestID: "t-me", method: "GET", url: `${base}/me`, host, identity: v1.id, response: { status: 200 } })
  WebCredential.renew({ sessionID: sid, from: v1.id }) // v1 → expired, keeps auth; v2 active
  return v1.id
}

describe("SessionInvalidation.check — broken session invalidation (#76 / CWE-613)", () => {
  test("raises a finding when the OLD session is still accepted after re-auth", async () => {
    await withSession(async (sid) => {
      const oldId = expiredCred(sid)
      srv.oldAccepted = true
      expect(await SessionInvalidation.check(sid, oldId)).toBe(true)
      const findings = Vulnerability.get(sid)
      expect(findings.some((f) => f.cwe_id === "CWE-613")).toBe(true)
    })
  })

  test("no finding when the OLD session was properly invalidated", async () => {
    await withSession(async (sid) => {
      const oldId = expiredCred(sid)
      srv.oldAccepted = false // app rejects the old token
      expect(await SessionInvalidation.check(sid, oldId)).toBe(false)
      expect(Vulnerability.get(sid).some((f) => f.cwe_id === "CWE-613")).toBe(false)
    })
  })

  test("no-op on a still-active credential (only checks superseded ones)", async () => {
    await withSession(async (sid) => {
      const cred = WebCredential.add({ sessionID: sid, label: "admin", headers: { Cookie: "sid=OLD" } })
      srv.oldAccepted = true
      expect(await SessionInvalidation.check(sid, cred.id)).toBe(false) // active, not expired → skip
    })
  })
})
