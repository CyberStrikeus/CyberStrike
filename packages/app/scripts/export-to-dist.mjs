// Next static export writes to `out/`, but the CyberStrike server, the CLI binary embed
// (build.ts) and the Electron desktop renderer all read the web UI from `packages/app/dist`.
// Mirror the export into `dist/` so one `next build` feeds every surface. Cross-platform
// (fs.cpSync), so it works the same in CI on Linux/macOS/Windows.
import { cpSync, existsSync, rmSync } from "node:fs"
import path from "node:path"

const root = path.resolve(import.meta.dirname, "..")
const out = path.join(root, "out")
const dist = path.join(root, "dist")

if (!existsSync(path.join(out, "index.html"))) {
  console.error("[export-to-dist] out/index.html missing — did `next build` (output: export) run?")
  process.exit(1)
}

rmSync(dist, { recursive: true, force: true })
cpSync(out, dist, { recursive: true })
console.log("[export-to-dist] copied out/ → dist/")
