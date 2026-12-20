import { describe, expect, test } from "bun:test"
import { ReauthMode } from "../../../src/session/web/reauth"
import { WebCredential } from "../../../src/session/web/web-credential"
import { WebRole } from "../../../src/session/web/web-role"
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

function staleCred(sid: string) {
  const role = WebRole.add({ sessionID: sid, name: "Admin", level: 3, discoveredFrom: "user" })
  return WebCredential.add({ sessionID: sid, label: "admin", headers: { Cookie: "sid=OLD" }, roleID: role.id })
}

describe("ReauthMode.prepare — renew into a fresh credential (#76)", () => {
  test("prepare mints a fresh credential, enters refresh mode, holds the gate until auth is captured", async () => {
    await withSession(async (sid) => {
      const old = staleCred(sid)
      const freshId = ReauthMode.prepare(sid, old.id)!
      expect(freshId).not.toBe(old.id)
      expect(ReauthMode.isActive(sid)).toBe(true) // ingest suppressed
      expect(ReauthMode.isPending(sid)).toBe(true) // gate held — no fresh auth yet
      expect(ReauthMode.credential(sid)).toBe(freshId)
      // old expired, fresh active with no auth yet
      expect(WebCredential.getById(old.id)!.status).toBe("expired")
      expect(WebCredential.anyAuth(WebCredential.getById(freshId)!.authByHost)).toBe(false)

      // The re-login captures into the FRESH credential → gate releases, ingest stays suppressed.
      expect(ReauthMode.handleIngest(sid, freshId, rawWith("sid=NEW"))).toBe(true)
      expect(WebCredential.authForHost(WebCredential.getById(freshId)!.authByHost, "app.test")).toEqual({ Cookie: "sid=NEW" })
      expect(ReauthMode.isPending(sid)).toBe(false) // gate released
      expect(ReauthMode.isActive(sid)).toBe(true) // still suppressing ingest until the browser closes

      // Further browser traffic during refresh is still consumed (never reaches Vortex/inspection).
      expect(ReauthMode.handleIngest(sid, freshId, rawWith("sid=NEW"))).toBe(true)

      ReauthMode.end(sid)
      expect(ReauthMode.isActive(sid)).toBe(false)
      expect(ReauthMode.isPending(sid)).toBe(false)
    })
  })

  test("prepare on an unknown credential returns undefined and does not enter refresh mode", async () => {
    await withSession(async (sid) => {
      expect(ReauthMode.prepare(sid, "nope")).toBeUndefined()
      expect(ReauthMode.isActive(sid)).toBe(false)
    })
  })

  test("outside refresh mode handleIngest returns false (normal ingest proceeds)", async () => {
    await withSession(async (sid) => {
      const cred = staleCred(sid)
      expect(ReauthMode.handleIngest(sid, cred.id, rawWith("sid=x"))).toBe(false)
    })
  })

  test("refresh mode is per-session", async () => {
    await withSession(async (sid) => {
      const old = staleCred(sid)
      ReauthMode.prepare(sid, old.id)
      expect(ReauthMode.isActive("other")).toBe(false)
      expect(ReauthMode.handleIngest("other", old.id, rawWith("sid=x"))).toBe(false)
    })
  })
})
