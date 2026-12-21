import { describe, expect, test } from "bun:test"
import { Intel } from "../../src/methodology/intel"
import { Session } from "../../src/session"
import { Instance } from "../../src/project/instance"
import { tmpdir } from "../fixture/fixture"

async function withSession(fn: (sid: string) => Promise<void>) {
  await using dir = await tmpdir({ git: true })
  await Instance.provide({ directory: dir.path, fn: async () => fn((await Session.create({})).id) })
}

describe("Intel.query — agent-facing pull (#88)", () => {
  test("filters by asset, target_class tag, and type", async () => {
    await withSession(async (sid) => {
      Intel.add({ sessionID: sid, data: { type: "endpoint", title: "A", asset: "api.test" } })
      Intel.add({ sessionID: sid, data: { type: "credential", title: "B", asset: "api.test", tags: ["target:idor"] } })
      Intel.add({ sessionID: sid, data: { type: "endpoint", title: "C", asset: "other.test" } })

      expect(Intel.query(sid).length).toBe(3) // all
      expect(Intel.query(sid, { asset: "api.test" }).map((e) => e.title).sort()).toEqual(["A", "B"])
      expect(Intel.query(sid, { targetClass: "idor" }).map((e) => e.title)).toEqual(["B"])
      expect(Intel.query(sid, { type: "endpoint" }).map((e) => e.title).sort()).toEqual(["A", "C"])
      expect(Intel.query(sid, { asset: "api.test", type: "endpoint" }).map((e) => e.title)).toEqual(["A"])
    })
  })

  test("empty when nothing matches", async () => {
    await withSession(async (sid) => {
      Intel.add({ sessionID: sid, data: { type: "endpoint", title: "A", asset: "api.test" } })
      expect(Intel.query(sid, { asset: "nope.test" })).toEqual([])
    })
  })
})
