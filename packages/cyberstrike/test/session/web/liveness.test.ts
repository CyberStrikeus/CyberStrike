import { describe, expect, test, afterAll } from "bun:test"
import { Liveness } from "../../../src/session/web/liveness"
import { WebCredential } from "../../../src/session/web/web-credential"
import { ingestBrowserTransaction, livenessProbeFor, loginRequestFor, dropSession } from "../../../src/session/web/vortex-bridge"
import { ReauthMode } from "../../../src/session/web/reauth"
import { Session } from "../../../src/session"
import { Instance } from "../../../src/project/instance"
import { tmpdir } from "../../fixture/fixture"

// A real local server: /me is authed (200 only with the cookie AND while `alive`), else 401. This
// drives the probe-replay path end-to-end (governedSend → real socket), no mocks.
const srv = { alive: true }
const server = Bun.serve({
  port: 0,
  fetch(req) {
    const url = new URL(req.url)
    if (url.pathname === "/me") {
      if (!srv.alive) return new Response("expired", { status: 401 })
      const cookie = req.headers.get("cookie") ?? ""
      if (!cookie.includes("sid=")) return new Response("no auth", { status: 401 })
      return new Response(JSON.stringify({ user: "admin" }), { status: 200, headers: { "content-type": "application/json" } })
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
      srv.alive = true
      const sid = (await Session.create({})).id
      try {
        await fn(sid)
      } finally {
        dropSession(sid)
      }
    },
  })
}

function authedProbe(sid: string): string {
  const cred = WebCredential.add({ sessionID: sid, label: "admin", headers: { Cookie: "sid=abc" } })
  ingestBrowserTransaction({
    sessionID: sid,
    requestID: "t-me",
    method: "GET",
    url: `${base}/me`,
    host,
    identity: cred.id,
    response: { status: 200, headers: { "content-type": "application/json" } },
  })
  return cred.id
}

describe("Liveness — probe selection", () => {
  test("picks an identity-reflecting authed 200 GET over a query/param endpoint", async () => {
    await withSession(async (sid) => {
      const cred = WebCredential.add({ sessionID: sid, label: "admin", headers: { Cookie: "sid=abc" } })
      ingestBrowserTransaction({ sessionID: sid, requestID: "t-data", method: "GET", url: `${base}/api/data?id=5`, host, identity: cred.id, response: { status: 200 } })
      ingestBrowserTransaction({ sessionID: sid, requestID: "t-me", method: "GET", url: `${base}/me`, host, identity: cred.id, response: { status: 200 } })
      const probe = livenessProbeFor(sid, cred.id)
      expect(probe?.url).toBe(`${base}/me`)
    })
  })

  test("returns undefined when there is no authed 200 GET for the identity (fail-open input)", async () => {
    await withSession(async (sid) => {
      const cred = WebCredential.add({ sessionID: sid, label: "admin", headers: { Cookie: "sid=abc" } })
      // only a 401 and a POST exist → no suitable probe
      ingestBrowserTransaction({ sessionID: sid, requestID: "t-401", method: "GET", url: `${base}/me`, host, identity: cred.id, response: { status: 401 } })
      ingestBrowserTransaction({ sessionID: sid, requestID: "t-post", method: "POST", url: `${base}/do`, host, identity: cred.id, response: { status: 200 } })
      expect(livenessProbeFor(sid, cred.id)).toBeUndefined()
    })
  })
})

describe("Liveness — confirm via real probe replay", () => {
  test("alive session → live, not stale", async () => {
    await withSession(async (sid) => {
      const id = authedProbe(sid)
      srv.alive = true
      expect(await Liveness.confirm(sid, id)).toBe("live")
      expect(Liveness.anyStale(sid)).toBe(false)
    })
  })

  test("expired session (probe 401) → stale, anyStale true for the authed credential", async () => {
    await withSession(async (sid) => {
      const id = authedProbe(sid)
      srv.alive = false
      expect(await Liveness.confirm(sid, id)).toBe("stale")
      expect(Liveness.isStale(sid, id)).toBe(true)
      expect(Liveness.anyStale(sid)).toBe(true)
    })
  })

  test("no probe available → unknown (fail-open: never gates)", async () => {
    await withSession(async (sid) => {
      const cred = WebCredential.add({ sessionID: sid, label: "admin", headers: { Cookie: "sid=abc" } })
      expect(await Liveness.confirm(sid, cred.id)).toBe("unknown")
      expect(Liveness.anyStale(sid)).toBe(false)
    })
  })
})

describe("Liveness — gate release on re-auth", () => {
  test("a credential update (human re-auth) clears the stale mark", async () => {
    await withSession(async (sid) => {
      const id = authedProbe(sid)
      srv.alive = false
      await Liveness.confirm(sid, id)
      expect(Liveness.anyStale(sid)).toBe(true)
      // Human re-authenticates → credential auth refreshed → WebCredential.Event.Updated fires.
      WebCredential.update({ id, sessionID: sid, headers: { "*": { Cookie: "sid=fresh" } } })
      await new Promise((r) => setTimeout(r, 20)) // let the Database.effect-published event drain
      expect(Liveness.anyStale(sid)).toBe(false)
      expect(Liveness.stateOf(sid, id)).toBe("unknown")
    })
  })
})

describe("loginRequestFor — re-auth locator (#76 phase 2)", () => {
  test("picks the login POST that set a cookie over ordinary authed traffic", async () => {
    await withSession(async (sid) => {
      const cred = WebCredential.add({ sessionID: sid, label: "admin", headers: { Cookie: "sid=abc" } })
      ingestBrowserTransaction({ sessionID: sid, requestID: "t-get", method: "GET", url: `${base}/me`, host, identity: cred.id, response: { status: 200 } })
      ingestBrowserTransaction({ sessionID: sid, requestID: "t-login", method: "POST", url: `${base}/api/login`, host, identity: cred.id, response: { status: 200, headers: { "set-cookie": "sid=abc; HttpOnly" } } })
      const login = loginRequestFor(sid, cred.id)
      expect(login?.url).toBe(`${base}/api/login`)
      expect(login?.method).toBe("POST")
      expect(login?.requestId).toBe("t-login")
    })
  })

  test("falls back to a login-ish path even without an observed Set-Cookie", async () => {
    await withSession(async (sid) => {
      const cred = WebCredential.add({ sessionID: sid, label: "admin", headers: { Cookie: "sid=abc" } })
      ingestBrowserTransaction({ sessionID: sid, requestID: "t-signin", method: "POST", url: `${base}/auth/signin`, host, identity: cred.id, response: { status: 302 } })
      expect(loginRequestFor(sid, cred.id)?.requestId).toBe("t-signin")
    })
  })

  test("returns undefined when the corpus shows no login request for the identity", async () => {
    await withSession(async (sid) => {
      const cred = WebCredential.add({ sessionID: sid, label: "admin", headers: { Cookie: "sid=abc" } })
      ingestBrowserTransaction({ sessionID: sid, requestID: "t-data", method: "GET", url: `${base}/api/data`, host, identity: cred.id, response: { status: 200 } })
      expect(loginRequestFor(sid, cred.id)).toBeUndefined()
    })
  })
})

describe("Liveness.report — explicit subagent feedback (#76)", () => {
  test("working:true marks the credential live and clears suspicion (synchronous)", async () => {
    await withSession(async (sid) => {
      const id = authedProbe(sid)
      Liveness.report(sid, id, true)
      expect(Liveness.stateOf(sid, id)).toBe("live")
      expect(Liveness.anyStale(sid)).toBe(false)
    })
  })

  test("working:false runs the confirmation probe immediately — stale when the session is dead", async () => {
    await withSession(async (sid) => {
      const id = authedProbe(sid)
      srv.alive = false
      Liveness.report(sid, id, false) // fires confirm()
      await new Promise((r) => setTimeout(r, 60)) // let the probe resolve
      expect(Liveness.isStale(sid, id)).toBe(true)
    })
  })

  test("working:false does NOT gate when the probe still passes (false report is de-noised)", async () => {
    await withSession(async (sid) => {
      const id = authedProbe(sid)
      srv.alive = true // session actually fine
      Liveness.report(sid, id, false)
      await new Promise((r) => setTimeout(r, 60))
      expect(Liveness.anyStale(sid)).toBe(false)
    })
  })
})

describe("Liveness — active heartbeat (#76 phase 3)", () => {
  test("detects expiry proactively on a due credential (no passive 401 needed)", async () => {
    await withSession(async (sid) => {
      const id = authedProbe(sid)
      srv.alive = false
      await Liveness.heartbeat(sid) // first probe is due (lastCheck=0)
      expect(Liveness.isStale(sid, id)).toBe(true)
      expect(Liveness.anyStale(sid)).toBe(true)
    })
  })

  test("paces probes — a credential checked within the interval is not re-probed", async () => {
    await withSession(async (sid) => {
      const id = authedProbe(sid)
      srv.alive = true
      await Liveness.heartbeat(sid)
      expect(Liveness.stateOf(sid, id)).toBe("live")
      // Session dies, but the next heartbeat is within the interval → NOT re-probed → stays "live".
      srv.alive = false
      await Liveness.heartbeat(sid)
      expect(Liveness.stateOf(sid, id)).toBe("live")
    })
  })

  test("skips the heartbeat entirely while the session is re-authenticating", async () => {
    await withSession(async (sid) => {
      const id = authedProbe(sid)
      ReauthMode.begin(sid, id)
      srv.alive = false
      await Liveness.heartbeat(sid) // suppressed — mid-refresh
      expect(Liveness.stateOf(sid, id)).toBe("unknown")
      ReauthMode.end(sid)
    })
  })

  test("ignores anonymous / no-auth credentials", async () => {
    await withSession(async (sid) => {
      const anon = WebCredential.add({ sessionID: sid, label: "anonymous" })
      ingestBrowserTransaction({ sessionID: sid, requestID: "t-me", method: "GET", url: `${base}/me`, host, identity: anon.id, response: { status: 200 } })
      srv.alive = false
      await Liveness.heartbeat(sid)
      expect(Liveness.anyStale(sid)).toBe(false)
    })
  })
})

describe("Liveness — suspicion threshold", () => {
  test("anonymous credential is never gated even if marked", async () => {
    await withSession(async (sid) => {
      const anon = WebCredential.add({ sessionID: sid, label: "anonymous" })
      ingestBrowserTransaction({ sessionID: sid, requestID: "t-me", method: "GET", url: `${base}/me`, host, identity: anon.id, response: { status: 200 } })
      srv.alive = false
      await Liveness.confirm(sid, anon.id) // would be stale, but anon has no replayable auth anyway
      expect(Liveness.anyStale(sid)).toBe(false)
    })
  })
})
