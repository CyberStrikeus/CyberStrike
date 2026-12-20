import { describe, expect, test } from "bun:test"
import { ReauthMode } from "../../../src/session/web/reauth"
import { WebCredential } from "../../../src/session/web/web-credential"
import { Session } from "../../../src/session"
import { Instance } from "../../../src/project/instance"
import { tmpdir } from "../../fixture/fixture"

async function withSession(fn: (sid: string) => Promise<void>) {
  await using dir = await tmpdir({ git: true })
  await Instance.provide({
    directory: dir.path,
    fn: async () => fn((await Session.create({})).id),
  })
}

const rawWith = (cookie: string) => `GET /me HTTP/1.1\r\nHost: app.test\r\nCookie: ${cookie}\r\n\r\n`

describe("ReauthMode — refresh-mode ingest is auth-only (#76 phase 2)", () => {
  test("while refreshing, an ingest refreshes the credential's auth and is consumed (caller returns early)", async () => {
    await withSession(async (sid) => {
      const cred = WebCredential.add({ sessionID: sid, label: "admin", headers: { Cookie: "sid=old" } })
      expect(WebCredential.authForHost(WebCredential.getById(cred.id)!.authByHost, "app.test")).toEqual({ Cookie: "sid=old" })

      ReauthMode.begin(sid, cred.id)
      expect(ReauthMode.isActive(sid)).toBe(true)
      expect(ReauthMode.credential(sid)).toBe(cred.id)

      // The consumed=true return is what makes the ingest route skip Vortex/inspection (no restart).
      expect(ReauthMode.handleIngest(sid, cred.id, rawWith("sid=new"))).toBe(true)

      // Auth for the host was refreshed to the new cookie.
      expect(WebCredential.authForHost(WebCredential.getById(cred.id)!.authByHost, "app.test")).toEqual({ Cookie: "sid=new" })
    })
  })

  test("outside refresh mode handleIngest returns false (normal ingest proceeds)", async () => {
    await withSession(async (sid) => {
      const cred = WebCredential.add({ sessionID: sid, label: "admin", headers: { Cookie: "sid=old" } })
      expect(ReauthMode.isActive(sid)).toBe(false)
      expect(ReauthMode.handleIngest(sid, cred.id, rawWith("sid=new"))).toBe(false)
    })
  })

  test("end() clears refresh mode so normal ingest resumes", async () => {
    await withSession(async (sid) => {
      const cred = WebCredential.add({ sessionID: sid, label: "admin", headers: { Cookie: "sid=old" } })
      ReauthMode.begin(sid, cred.id)
      expect(ReauthMode.handleIngest(sid, cred.id, rawWith("sid=new"))).toBe(true)
      ReauthMode.end(sid)
      expect(ReauthMode.isActive(sid)).toBe(false)
      expect(ReauthMode.handleIngest(sid, cred.id, rawWith("sid=x"))).toBe(false)
    })
  })

  test("refresh mode is per-session (another session is unaffected)", async () => {
    await withSession(async (sid) => {
      const cred = WebCredential.add({ sessionID: sid, label: "admin", headers: { Cookie: "sid=old" } })
      ReauthMode.begin(sid, cred.id)
      expect(ReauthMode.isActive("other-session")).toBe(false)
      expect(ReauthMode.handleIngest("other-session", cred.id, rawWith("sid=new"))).toBe(false)
    })
  })
})
