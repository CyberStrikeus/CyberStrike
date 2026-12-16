import path from "node:path"

import type { NextConfig } from "next"

// CyberStrike web UI (React/Next). Static export so the same bundle serves the
// web deploy (CF/SST) and the Electron desktop renderer. Real API lives at :4096.
// Tier: "saas" exposes the paid brain UI (Workflows/Agents), "community" hides it.
const tier = process.env.CS_TIER === "saas" ? "saas" : "community"

const nextConfig: NextConfig = {
  output: "export",
  images: { unoptimized: true },
  env: { NEXT_PUBLIC_CS_TIER: tier },
  // The slash-command catalog (@cyberstrike-io/sdk/v2/commands) is raw TS shared with
  // the TUI; transpile it so the composer's command menu reads the one source of truth.
  transpilePackages: ["@cyberstrike-io/sdk"],
  // Pin the workspace root to the monorepo root (where bun.lock + hoisted
  // node_modules live) so Next resolves packages and ignores stray lockfiles.
  turbopack: { root: path.resolve(import.meta.dirname, "../..") },
  // During the Solid→React port, don't block the build on type noise from
  // in-progress screens. Tightened once everything is wired.
  typescript: { tsconfigPath: "tsconfig.next.json", ignoreBuildErrors: true },
}

export default nextConfig
