// Tier gate for the paid brain UI. On predev/prebuild: CS_TIER=saas injects the
// @cyberstrike-io/brain-ui screens+routes into this app; anything else removes
// them so the community build never bundles the brain UI. The generated paths
// are git-ignored. See packages/brain-ui/README.md.
import { cpSync, mkdirSync, rmSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const app = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const brain = resolve(app, "../brain-ui")
const tier = process.env.CS_TIER === "saas" ? "saas" : "community"

const files = [
  ["screens/agents.tsx", "src/components/cyberstrike/agents.tsx"],
  ["screens/workflows.tsx", "src/components/cyberstrike/workflows.tsx"],
  ["routes/agents/page.tsx", "src/app/(admin)/cs/agents/page.tsx"],
  ["routes/workflows/page.tsx", "src/app/(admin)/cs/workflows/page.tsx"],
]

for (const [from, to] of files) {
  const dest = resolve(app, to)
  if (tier === "saas") {
    mkdirSync(dirname(dest), { recursive: true })
    cpSync(resolve(brain, from), dest)
    continue
  }
  rmSync(dest, { force: true })
}
if (tier !== "saas")
  for (const d of ["agents", "workflows"]) rmSync(resolve(app, "src/app/(admin)/cs", d), { recursive: true, force: true })

console.log(`[brain-sync] tier=${tier} → brain UI ${tier === "saas" ? "injected" : "excluded"}`)
