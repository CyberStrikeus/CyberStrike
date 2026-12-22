import { describe, expect, test } from "bun:test"
import { UsageLog } from "../../src/stats/usage-log"
import { aggregateLog } from "../../src/cli/cmd/stats"

const tok = (input: number, output = 0, read = 0, write = 0) => ({
  input,
  output,
  reasoning: 0,
  cache: { read, write },
})
const entry = (sessionID: string, agent: string | undefined, input: number, cost: number): UsageLog.Entry => ({
  ts: Date.now(),
  sessionID,
  agent,
  providerID: "anthropic",
  modelID: "claude",
  tokens: tok(input, 1, input * 2, 0),
  cost,
})

describe("UsageLog.parse", () => {
  test("parses valid JSONL lines, skips blank and torn lines", () => {
    const raw = [
      JSON.stringify(entry("s1", "wstg-input-validation", 100, 0.5)),
      "", // blank
      JSON.stringify(entry("s1", "wstg-input-validation", 50, 0.25)),
      '{"ts":123,"sessionID":"s2","tokens": {"inp', // torn/partial line
      JSON.stringify(entry("s2", "cyberstrike", 10, 0.1)),
    ].join("\n")
    const out = UsageLog.parse(raw)
    expect(out.length).toBe(3) // 2 blank/torn dropped
    expect(out[0].agent).toBe("wstg-input-validation")
  })

  test("empty input yields no entries", () => {
    expect(UsageLog.parse("").length).toBe(0)
    expect(UsageLog.parse("\n\n").length).toBe(0)
  })
})

describe("aggregateLog — dispatch + request COUNTS per agent", () => {
  const entries: UsageLog.Entry[] = [
    entry("sA1", "wstg-input-validation", 100, 0.5), // agent A, session 1, step 1
    entry("sA1", "wstg-input-validation", 200, 0.5), // agent A, session 1, step 2
    entry("sA2", "wstg-input-validation", 300, 1.0), // agent A, session 2, step 1
    entry("sB1", "cyberstrike", 10, 0.1), // agent B, session 1
    entry("sC1", undefined, 5, 0.05), // no agent -> "(unknown)"
  ]
  const { byAgent, totalCost } = aggregateLog(entries)

  test("dispatches = distinct sessions the agent ran in", () => {
    expect(byAgent["wstg-input-validation"].dispatches).toBe(2) // sA1, sA2
    expect(byAgent["cyberstrike"].dispatches).toBe(1)
  })

  test("requests = number of logged steps (model calls)", () => {
    expect(byAgent["wstg-input-validation"].requests).toBe(3) // 3 steps
    expect(byAgent["cyberstrike"].requests).toBe(1)
  })

  test("tokens summed per agent (input + cache read)", () => {
    expect(byAgent["wstg-input-validation"].tokens.input).toBe(600) // 100+200+300
    expect(byAgent["wstg-input-validation"].tokens.cache.read).toBe(1200) // 2x input each
  })

  test("agentless entries bucket under (unknown); cost summed overall", () => {
    expect(byAgent["(unknown)"].requests).toBe(1)
    expect(totalCost).toBeCloseTo(2.15, 5) // 0.5+0.5+1.0+0.1+0.05
  })
})
