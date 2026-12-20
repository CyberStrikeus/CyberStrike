import { describe, test, expect, afterAll } from "bun:test"
import path from "path"
import { Instance } from "../../src/project/instance"
import { Session } from "../../src/session"
import { InspectionQueue } from "../../src/inspection/queue"
import { InspectionDispatcher } from "../../src/inspection/dispatcher"
import { Liveness } from "../../src/session/web/liveness"
import { WebCredential } from "../../src/session/web/web-credential"
import { ingestBrowserTransaction } from "../../src/session/web/vortex-bridge"
import { Log } from "../../src/util/log"

const projectRoot = path.join(__dirname, "../..")
Log.init({ print: false })

// Real local server for the liveness-gate test: /me is 401 while `srv.alive` is false (expired session).
const srv = { alive: true }
const gateServer = Bun.serve({
  port: 0,
  fetch(req) {
    if (new URL(req.url).pathname === "/me" && !srv.alive) return new Response("expired", { status: 401 })
    return new Response("ok", { status: 200 })
  },
})
const gateBase = `http://127.0.0.1:${gateServer.port}`
const gateHost = `127.0.0.1:${gateServer.port}`
afterAll(() => gateServer.stop(true))

function run(fn: (sessionID: string) => void | Promise<void>) {
  return Instance.provide({
    directory: projectRoot,
    fn: async () => {
      const session = await Session.create({})
      try {
        await fn(session.id)
      } finally {
        await Session.remove(session.id)
      }
    },
  })
}

describe("InspectionDispatcher", () => {
  // The old loop did `if (agents.length === 0) continue` BEFORE markExamined, so an endpoint that maps
  // to no specialist stayed pending forever — the queue never drained and the lifecycle never reached
  // "complete" (webhook never fired). resolve() → [] never calls dispatch(), so there is no LLM here.
  test("item with no routable agent is still marked examined (queue drains, #19)", () =>
    run(async (sid) => {
      const q = new InspectionQueue(sid, "web")
      q.flag({ key: "orphan", label: "orphan", meta: {} }, { type: "s", value: "v", priority: "medium" })
      const router = { resolve: async () => [], prompt: () => "" } as any
      const d = new InspectionDispatcher(q, router)
      await (d as any).loop()
      const counts = q.count()
      expect(counts.pending).toBe(0)
      expect(counts.examined).toBe(1)
    }))

  // ── Lease-based recovery (issue #38) — dispatch() stubbed so there are no live LLM calls ──────────

  test("successful dispatch marks the item examined exactly once", () =>
    run(async (sid) => {
      const q = new InspectionQueue(sid, "web")
      q.flag({ key: "ep", label: "ep", meta: {} }, { type: "s", value: "v", priority: "medium" })
      const router = { resolve: async () => ["specialist"], prompt: () => "" } as any
      const d = new InspectionDispatcher(q, router)
      let calls = 0
      ;(d as any).dispatch = async () => {
        calls++
      }
      await (d as any).loop()
      expect(calls).toBe(1)
      expect(q.count().examined).toBe(1)
      expect(q.count().pending).toBe(0)
    }))

  test("all-specialists-failed dispatch retries, then gives up (examined) — never skipped, never looping", () =>
    run(async (sid) => {
      const q = new InspectionQueue(sid, "web")
      q.flag({ key: "ep", label: "ep", meta: {} }, { type: "s", value: "v", priority: "medium" })
      const router = { resolve: async () => ["specialist"], prompt: () => "" } as any
      const d = new InspectionDispatcher(q, router)
      let calls = 0
      ;(d as any).dispatch = async () => {
        calls++
        throw new Error("boom") // every specialist fails (stall/timeout stand-in)
      }
      await (d as any).loop()
      // MAX_DISPATCH_ATTEMPTS default 2: dispatched → fail → retry → fail → give up. Item is drained
      // (examined) so the queue reaches "complete", and the loop terminates (no infinite retry).
      expect(calls).toBe(2)
      expect(q.count().pending).toBe(0)
      expect(q.count().examined).toBe(1)
    }))

  test("a partial success (one of two specialists ran) still drains the item", () =>
    run(async (sid) => {
      const q = new InspectionQueue(sid, "web")
      q.flag({ key: "ep", label: "ep", meta: {} }, { type: "s", value: "v", priority: "medium" })
      const router = { resolve: async () => ["a", "b"], prompt: () => "" } as any
      const d = new InspectionDispatcher(q, router)
      ;(d as any).dispatch = async (_item: any, agent: string) => {
        if (agent === "b") throw new Error("b failed")
      }
      await (d as any).loop()
      expect(q.count().examined).toBe(1)
      expect(q.count().pending).toBe(0)
    }))

  // #80 — the worker pool caps concurrent specialists at CONCURRENCY and actually runs them in parallel
  // (the old per-pass batch barrier would too for an up-front batch; the trickle test below is what it
  // failed). dispatch() is stubbed, so there are no live LLM calls.
  test("runs up to CONCURRENCY specialists in parallel and drains all (#80)", () =>
    run(async (sid) => {
      const q = new InspectionQueue(sid, "web")
      for (let i = 0; i < 6; i++)
        q.flag({ key: "ep" + i, label: "ep" + i, meta: {} }, { type: "s", value: "v", priority: "medium" })
      const router = { resolve: async () => ["spec"], prompt: () => "" } as any
      const d = new InspectionDispatcher(q, router)
      let concurrent = 0
      let max = 0
      let done = 0
      ;(d as any).dispatch = async () => {
        concurrent++
        max = Math.max(max, concurrent)
        await new Promise((r) => setTimeout(r, 15))
        concurrent--
        done++
      }
      await (d as any).loop()
      expect(done).toBe(6)
      expect(max).toBeGreaterThan(1) // genuinely parallel
      expect(max).toBeLessThanOrEqual(3) // CONCURRENCY default
      expect(q.count().examined).toBe(6)
    }))

  // The regression #80 actually fixes: items that arrive ONE AT A TIME while specialists are already
  // running must still parallelize. The old loop snapshotted pending() once per pass and barriered on
  // the whole batch, so a trickle serialized behind the first slow specialist (max === 1). Here each
  // dispatch flags the next item + wakes — the pool must pick them up into free slots immediately.
  test("trickle-flagged items still parallelize, not serialize behind the running one (#80)", () =>
    run(async (sid) => {
      const q = new InspectionQueue(sid, "web")
      q.flag({ key: "ep0", label: "ep0", meta: {} }, { type: "s", value: "v", priority: "medium" })
      const router = { resolve: async () => ["spec"], prompt: () => "" } as any
      const d = new InspectionDispatcher(q, router)
      ;(d as any).running = true // loop() is called directly; running must be set so wake() nudges it
      const total = 6
      let next = 1
      let concurrent = 0
      let max = 0
      let done = 0
      ;(d as any).dispatch = async () => {
        concurrent++
        max = Math.max(max, concurrent)
        if (next < total) {
          const k = "ep" + next++
          q.flag({ key: k, label: k, meta: {} }, { type: "s", value: "v", priority: "medium" })
          d.wake()
        }
        await new Promise((r) => setTimeout(r, 20))
        concurrent--
        done++
      }
      await (d as any).loop()
      expect(done).toBe(total)
      expect(max).toBeGreaterThan(1) // old batch loop would be 1 here (serialized)
      expect(q.count().examined).toBe(total)
      expect(q.count().pending).toBe(0)
    }))

  // #76 phase 1 — the liveness gate. A confirmed-stale credential HOLDS dispatch (specialists must not
  // test a dead session): the item stays pending (so the lifecycle stays out of "complete") and no
  // dispatch runs. A human re-auth (WebCredential update) clears the stale mark and the loop resumes.
  // End-to-end: a real stale probe sets the state, not a stub.
  test("liveness gate holds dispatch while a credential is stale, resumes after re-auth (#76)", () =>
    run(async (sid) => {
      Liveness.reset()
      Liveness.start()
      const cred = WebCredential.add({ sessionID: sid, label: "admin", headers: { Cookie: "sid=abc" } })
      ingestBrowserTransaction({ sessionID: sid, requestID: "t-me", method: "GET", url: `${gateBase}/me`, host: gateHost, identity: cred.id, response: { status: 200 } })
      srv.alive = false
      expect(await Liveness.confirm(sid, cred.id)).toBe("stale")

      const q = new InspectionQueue(sid, "web")
      q.flag({ key: "ep", label: "ep", meta: {} }, { type: "s", value: "v", priority: "medium" })
      const router = { resolve: async () => ["spec"], prompt: () => "" } as any
      const d = new InspectionDispatcher(q, router)
      ;(d as any).running = true // loop() is driven directly; running lets wake() nudge it
      let calls = 0
      ;(d as any).dispatch = async () => {
        calls++
      }
      const loopDone = (d as any).loop()
      await new Promise((r) => setTimeout(r, 120))
      expect(calls).toBe(0) // HELD — the credential is stale
      expect(q.count().pending).toBe(1) // not drained → lifecycle not "complete"

      // Human re-auth refreshes the credential → WebCredential.Event.Updated clears the stale mark.
      WebCredential.update({ id: cred.id, sessionID: sid, headers: { "*": { Cookie: "sid=fresh" } } })
      await new Promise((r) => setTimeout(r, 25)) // let the event drain + stale clear
      d.wake() // re-evaluate the gate now instead of waiting the backstop poll
      await loopDone

      expect(calls).toBe(1) // resumed after re-auth
      expect(q.count().examined).toBe(1)
      expect(q.count().pending).toBe(0)
    }))
})
