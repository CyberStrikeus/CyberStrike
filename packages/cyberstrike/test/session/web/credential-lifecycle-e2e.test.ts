import { describe, expect, test, afterAll } from "bun:test"
import { Liveness } from "../../../src/session/web/liveness"
import { ReauthMode } from "../../../src/session/web/reauth"
import { WebCredential } from "../../../src/session/web/web-credential"
import { WebRole } from "../../../src/session/web/web-role"
import { ingestBrowserTransaction, dropSession } from "../../../src/session/web/vortex-bridge"
import { InspectionQueue } from "../../../src/inspection/queue"
import { InspectionDispatcher } from "../../../src/inspection/dispatcher"
import { Session } from "../../../src/session"
import { Instance } from "../../../src/project/instance"
import { Log } from "../../../src/util/log"
import { tmpdir } from "../../fixture/fixture"

Log.init({ print: false })

// Real target app. `accepted` holds the session cookies the server currently honours; /me is authed.
const accepted = new Set<string>(["sid=OLD"])
const server = Bun.serve({
  port: 0,
  fetch(req) {
    if (new URL(req.url).pathname === "/me") {
      const cookie = req.headers.get("cookie") ?? ""
      const ok = [...accepted].some((c) => cookie.includes(c))
      return new Response(ok ? "ok" : "expired", { status: ok ? 200 : 401 })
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
      Liveness.start()
      accepted.clear()
      accepted.add("sid=OLD")
      const sid = (await Session.create({})).id
      try {
        await fn(sid)
      } finally {
        dropSession(sid)
      }
    },
  })
}

const rawWith = (cookie: string) => `GET /me HTTP/1.1\r\nHost: ${host}\r\nCookie: ${cookie}\r\n\r\n`

describe("credential lifecycle — end-to-end recovery flow (#76)", () => {
  // Real InspectionQueue + InspectionDispatcher + Liveness + ReauthMode + WebCredential wired together;
  // only the LLM dispatch is stubbed (no live model). Simulates the browser's ingest HTTP calls.
  test("expiry pauses dispatch; renewal mints a fresh credential and resumes; old kept expired", async () => {
    await withSession(async (sid) => {
      // 1. The crawl captured an authenticated admin session (what the browser ingests).
      const role = WebRole.add({ sessionID: sid, name: "Admin", level: 3, discoveredFrom: "user" })
      const cred = WebCredential.add({ sessionID: sid, label: "admin", headers: { Cookie: "sid=OLD" }, roleID: role.id })
      ingestBrowserTransaction({ sessionID: sid, requestID: "t-me", method: "GET", url: `${base}/me`, host, identity: cred.id, response: { status: 200 } })

      // 2. Real dispatcher; only the specialist dispatch (the LLM call) is stubbed.
      const q = new InspectionQueue(sid, "web")
      q.flag({ key: "ep", label: "ep", meta: {} }, { type: "s", value: "v", priority: "medium" })
      const router = { resolve: async () => ["spec"], prompt: () => "" } as any
      const d = new InspectionDispatcher(q, router)
      ;(d as any).running = true
      const dispatched: string[] = []
      ;(d as any).dispatch = async (item: any) => {
        dispatched.push(item.target_key)
      }

      // 3. The session expires mid-run: the server stops honouring sid=OLD.
      accepted.clear()
      expect(await Liveness.confirm(sid, cred.id)).toBe("stale")
      expect(Liveness.anyStale(sid)).toBe(true)

      // 4. The dispatcher HOLDS — no specialist tests the dead session; the item stays pending.
      const loop = (d as any).loop() as Promise<void>
      await new Promise((r) => setTimeout(r, 120))
      expect(dispatched).toEqual([])
      expect(q.count().pending).toBe(1)
      expect(q.count().examined).toBe(0)

      // 5. Recovery: RENEW (what auto-reauth + the refresh browser do) — mint a fresh credential and
      //    capture the re-login into it. The old credential is kept.
      const freshId = ReauthMode.prepare(sid, cred.id)!
      expect(freshId).not.toBe(cred.id)
      accepted.add("sid=NEW")
      ReauthMode.handleIngest(sid, freshId, rawWith("sid=NEW")) // browser re-login capture

      // 6. Gate releases → the paused queue resumes where it stopped (not a restart).
      d.wake()
      await loop
      expect(dispatched).toEqual(["ep"])
      expect(q.count().examined).toBe(1)
      expect(q.count().pending).toBe(0)

      // 7. Versioning: old kept (expired, old auth preserved), fresh is the active session.
      expect(WebCredential.getById(cred.id)!.status).toBe("expired")
      expect(WebCredential.getById(cred.id)!.authByHost["*"]).toEqual({ Cookie: "sid=OLD" })
      const fresh = WebCredential.getById(freshId)!
      expect(fresh.status).toBe("active")
      expect(WebCredential.authForHost(fresh.authByHost, host)).toEqual({ Cookie: "sid=NEW" })
      expect(WebCredential.activeForRole(sid, role.id)!.id).toBe(freshId)
      expect(WebCredential.forRole(sid, role.id).map((c) => c.id)).toEqual([freshId, cred.id])
    })
  })
})
