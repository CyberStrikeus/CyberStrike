import { describe, expect, test } from "bun:test"
import { HackbrowserStatus } from "../../src/session/hackbrowser-status"

const base = {
  sessionID: "ses_status",
  targetUrl: "https://app.example.com",
  pagesExplored: 0,
  capturedEndpoints: 0,
  errors: [] as string[],
  startedAt: 1,
}

describe("HackbrowserStatus.Phase", () => {
  test("a stopped run is a distinct outcome from a completed one", () => {
    expect(HackbrowserStatus.Phase.safeParse("stopped").success).toBe(true)
    expect(HackbrowserStatus.Phase.safeParse("completed").success).toBe(true)
    expect(HackbrowserStatus.Phase.safeParse("stopped").data).not.toBe(
      HackbrowserStatus.Phase.safeParse("completed").data,
    )
  })

  test("keeps the pre-existing phases and rejects unknown ones", () => {
    for (const p of ["starting", "crawling", "completed", "failed"]) {
      expect(HackbrowserStatus.Phase.safeParse(p).success).toBe(true)
    }
    expect(HackbrowserStatus.Phase.safeParse("aborted").success).toBe(false)
  })

  test("Info accepts a stopped status with a finish time", () => {
    const parsed = HackbrowserStatus.Info.safeParse({ ...base, phase: "stopped", finishedAt: 2 })
    expect(parsed.success).toBe(true)
  })
})
