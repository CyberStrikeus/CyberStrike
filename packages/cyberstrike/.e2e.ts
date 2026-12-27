import { bootstrap } from "./src/cli/bootstrap"
import { SkillInspectionRunner } from "./src/inspection/skill-inspection"
const SID = "ses_d5c31f531ffeYVlgDkE3Xu2Vxc"
await bootstrap(process.cwd(), async () => {
  const r = new SkillInspectionRunner(SID)
  let done = false; r.onDrain = () => { done = true }
  console.log(`[e2e2] ${new Date().toISOString()} wake ${SID} (concurrency ${process.env.CYBERSTRIKE_SKILL_DISPATCH_CONCURRENCY})`)
  r.wake()
  const start = Date.now(), MAX = 50*60_000
  while (!done && Date.now()-start < MAX) await new Promise((x)=>setTimeout(x,3000))
  console.log(`[e2e2] ${new Date().toISOString()} done=${done} elapsed=${Math.round((Date.now()-start)/1000)}s`)
})
process.exit(0)
