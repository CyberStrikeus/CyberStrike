// STEP-1 harness (additive, NOT a *.test.ts so it stays out of the CI test run): measure the real
// cost of the `runCorpusAnalysis` recompute that H1 is about. Reproduces the bridge's composition:
//   store.addSignals(analyzeCorpus(store.all(), r => !ACCESS_RULE_IDS, { valueIndex: chainIndex.map() }))
// Reports, per N, with realistic VARIED body sizes:
//   - SqliteStore.all()  (SELECT + JSON.parse) alone
//   - analyzeCorpus      (batch non-access rules) alone
//   - full recompute     (what a cold runCorpusAnalysis tick pays)
//   - heap/rss deltas    (memory held by the parsed corpus)
// Run:  bun test/bench-corpus-analysis.ts   (from packages/vortex)
import { Database } from "bun:sqlite"
import { SqliteStore, defaultRegistry } from "../src/index"
import { ChainValueIndex } from "../src/corpus-incremental"
import type { Transaction } from "../src/transaction"

const ACCESS = new Set(["cross-identity-access", "unauthenticated-reach"])
const now = () => performance.now()
const ms = (t: number) => `${t.toFixed(1)}ms`
const mb = (b: number) => `${(b / 1048576).toFixed(1)}MB`

// Realistic spread: most small, some medium, a few large (bundles / API dumps).
const SMALL = "x".repeat(300)
const MED = "m".repeat(4_000)
const LARGE = "L".repeat(40_000)
function body(i: number): string {
  const base = i % 50 === 0 ? LARGE : i % 10 === 0 ? MED : SMALL
  // embed a couple of rule-relevant signatures in a fraction so batch rules actually fire
  const sig = i % 11 === 0 ? ' SQL syntax error near' : i % 13 === 0 ? ' Index of /uploads' : ""
  return `{"id":${i},"name":"user${i}","blob":"${base}"${sig ? `,"err":"${sig}"` : ""}}`
}
function tx(i: number): Transaction {
  return {
    id: `t${i}`,
    source: "browser",
    host: "app.test",
    identity: i % 3 === 0 ? "org1" : i % 3 === 1 ? "org2" : undefined,
    request: { method: i % 4 === 0 ? "POST" : "GET", url: `https://app.test/api/user/${i}?q=x`, headers: [{ name: "accept", value: "application/json" }], body: i % 4 === 0 ? `{"q":"${i}"}` : undefined },
    response: { status: i % 7 === 0 ? 500 : 200, headers: [{ name: "content-type", value: "application/json" }, { name: "server", value: "nginx/1.18.0" }], body: body(i) },
  }
}

function run(n: number) {
  const store = new SqliteStore(new Database(":memory:"), "bench")
  for (let i = 0; i < n; i++) store.add(tx(i))
  const registry = defaultRegistry()

  Bun.gc(true)
  const h0 = process.memoryUsage()

  let t = now()
  const all = store.all()
  const allMs = now() - t

  const h1 = process.memoryUsage()

  // prod passes the incrementally-maintained chain value index; build it once (ingest-amortized in prod)
  const chain = new ChainValueIndex()
  for (const x of all) chain.observe(x)

  t = now()
  const signals = registry.analyzeCorpus(all, (r) => !ACCESS.has(r.id), { valueIndex: chain.map() })
  const acMs = now() - t

  console.log(
    `N=${String(n).padStart(6)} | all()+parse ${ms(allMs).padStart(9)} | analyzeCorpus ${ms(acMs).padStart(9)} | ` +
      `FULL recompute ${ms(allMs + acMs).padStart(9)} | signals ${String(signals.length).padStart(6)} | ` +
      `corpus heap +${mb(h1.heapUsed - h0.heapUsed)} rss ${mb(h1.rss)}`,
  )
}

console.log("runCorpusAnalysis-equivalent cost (varied bodies: 88% 300B, 10% 4KB, 2% 40KB)\n")
for (const n of [1_000, 5_000, 20_000]) run(n)
