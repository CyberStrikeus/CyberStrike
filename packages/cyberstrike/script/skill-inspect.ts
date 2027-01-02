#!/usr/bin/env bun
// skill-inspect — read back a session's skill-driven behaviour from the JSONL dispatch log + the DB.
// Usage: bun run script/skill-inspect.ts [sessionID]   (defaults to the newest session with Inspect children)
//
// Merges two sources: the orchestration trail (SkillDispatchLog JSONL — what the runner planned/dispatched/
// capped) and the per-agent trail (message/part/skill_coverage/todo tables — what each specialist searched,
// loaded, tested and recorded), then prints a per-agent summary against the skill-usage criteria.
import { Database } from "bun:sqlite"
import fs from "fs"
import path from "path"
import os from "os"

const DB = path.join(os.homedir(), ".local/share/cyberstrike/cyberstrike.db")
const LOGDIR = path.join(os.homedir(), ".local/share/cyberstrike/log/skill-dispatch")
const db = new Database(DB, { readonly: true })

let SID = process.argv[2]
if (!SID) {
  SID = (db.query("SELECT parent_id FROM session WHERE title LIKE 'Inspect %(@wstg-%' AND parent_id IS NOT NULL ORDER BY time_created DESC LIMIT 1").get() as any)?.parent_id
  if (!SID) { console.log("skill-driven child bulunamadı — sessionID ver"); process.exit(0) }
}
console.log(`== skill-inspect ${SID} ==\n`)

// 1) Orchestration trail (JSONL)
const logf = path.join(LOGDIR, `${SID}.jsonl`)
if (fs.existsSync(logf)) {
  const events = fs.readFileSync(logf, "utf8").trim().split("\n").map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) as any[]
  const plans = events.filter((e) => e.event === "plan")
  console.log(`-- orchestration (${events.length} event, ${plans.length} pass) --`)
  for (const p of plans.slice(-3)) {
    const cats = Object.entries(p.plan || {}).filter(([, n]) => (n as number) > 0).map(([c, n]) => `${c}:${n}`)
    console.log(`  plan inv=${p.invSize} → ${cats.join(", ") || "(boş)"} | dispatched=${(p.dispatched || []).join(",")}`)
  }
  const caps = events.filter((e) => e.event === "cap")
  if (caps.length) console.log(`  ⚠️ capped (agent kaydetmedi, not_applicable): ${caps.map((c) => `${c.category}/${c.skill}`).join(", ")}`)
} else console.log(`-- orchestration JSONL yok (${logf}) — eski run ya da flag kapalıydı --`)

// 2) Per-agent trail (DB)
const kids = db.query("SELECT id,title,time_created FROM session WHERE parent_id=? AND title LIKE 'Inspect %(@wstg-%' ORDER BY time_created DESC LIMIT 15").all(SID) as any[]
console.log(`\n-- ${kids.length} specialist --`)
for (const k of kids) {
  const cat = (k.title || "").replace("Inspect ", "").replace(/ \(@.*/, "")
  const parts = db.query("SELECT data FROM part WHERE session_id=? ORDER BY id").all(k.id) as any[]
  const loads: string[] = [], searches: string[] = [], tools: Record<string, number> = {}
  let covCalls = 0
  for (const p of parts) {
    let d: any; try { d = JSON.parse(p.data) } catch { continue }
    if (d.type !== "tool") continue
    const t = d.tool, inp = d.state?.input || {}
    if (t === "skill") inp.action === "load" ? loads.push(inp.name) : searches.push(`${inp.action}`)
    else if (t === "record_coverage_note") { covCalls++; }
    else if (["http_replay", "http_replay_raw", "inject_probe"].includes(t) || t.startsWith("vortex_") || t.endsWith("_probe")) tools[t] = (tools[t] || 0) + 1
  }
  const todos = db.query("SELECT status FROM todo WHERE session_id=?").all(k.id) as any[]
  const open = todos.filter((x) => x.status === "pending" || x.status === "in_progress").length
  const live = Date.now() - ((db.query("SELECT max(time_updated) t FROM message WHERE session_id=?").get(k.id) as any)?.t || 0) < 90_000
  console.log(`\n  ### ${cat} [${live ? "KOŞUYOR" : "durdu"}]`)
  console.log(`    skill: search=${searches.length} load=[${[...new Set(loads)].join(", ") || "-"}]`)
  console.log(`    todo: ${todos.length} (${open} açık) | record_coverage_note çağrısı: ${covCalls}`)
  console.log(`    test: ${Object.entries(tools).map(([t, n]) => `${t}:${n}`).join(" ") || "-"}`)
}

// 3) Floor coverage state (skill_coverage)
console.log(`\n-- skill_coverage (gerçekten işaretlenen) --`)
const cov = db.query("SELECT category,skill,status,count(*) n FROM skill_coverage WHERE session_id=? GROUP BY category,skill,status ORDER BY category").all(SID) as any[]
const sent = cov.filter((c) => c.skill === "__ran__")
const units = cov.filter((c) => c.skill !== "__ran__")
console.log(`  kategori-sentinel: ${sent.map((c) => c.category).join(", ") || "-"}`)
for (const c of units) console.log(`  ${c.category}/${c.skill}: ${c.n}× [${c.status}]`)

// 4) Skill-engagement ledger (skill_usage) — per agent/category: pulled vs tested vs n/a vs untested.
// This is the "agent X çekti 100, test etti 60, uygulanmaz 10, dokunmadı 30" picture.
console.log(`\n-- skill_usage (agent skill defteri: çekti / test etti / uygulanmaz / dokunmadı) --`)
try {
  const usage = db.query("SELECT agent,category,status,count(*) n FROM skill_usage WHERE session_id=? GROUP BY agent,category,status ORDER BY agent,category").all(SID) as any[]
  if (!usage.length) console.log("  (kayıt yok — bu engagement'ta skill load edilmedi ya da eski run)")
  else {
    const by = new Map<string, { pulled: number; tested: number; na: number; untested: number }>()
    for (const r of usage) {
      const k = `${r.agent}\u0000${r.category ?? "(kategorisiz)"}`
      const t = by.get(k) ?? { pulled: 0, tested: 0, na: 0, untested: 0 }
      t.pulled += r.n
      if (r.status === "tested") t.tested += r.n
      else if (r.status === "not_applicable") t.na += r.n
      else t.untested += r.n
      by.set(k, t)
    }
    for (const [k, t] of by) {
      const [agent, cat] = k.split("\u0000")
      console.log(`  ${agent} / ${cat}: çekti=${t.pulled} test=${t.tested} uygulanmaz=${t.na} dokunmadı=${t.untested}`)
    }
  }
} catch {
  console.log("  (skill_usage tablosu yok — migration bu DB'de henüz çalışmamış)")
}
db.close()
