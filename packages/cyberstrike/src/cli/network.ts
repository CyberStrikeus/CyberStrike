import type { Argv, InferredOptionTypes } from "yargs"
import { Config } from "../config/config"

const options = {
  port: {
    type: "number" as const,
    describe: "port to listen on",
    default: 4096,
  },
  hostname: {
    type: "string" as const,
    describe: "hostname to listen on",
    default: "127.0.0.1",
  },
  mdns: {
    type: "boolean" as const,
    describe: "enable mDNS service discovery (defaults hostname to 0.0.0.0)",
    default: false,
  },
  "mdns-domain": {
    type: "string" as const,
    describe: "custom domain name for mDNS service (default: cyberstrike.local)",
    default: "cyberstrike.local",
  },
  cors: {
    type: "string" as const,
    array: true,
    describe: "additional domains to allow for CORS",
    default: [] as string[],
  },
}

export type NetworkOptions = InferredOptionTypes<typeof options>

export function withNetworkOptions<T>(yargs: Argv<T>) {
  return yargs.options(options)
}

export async function resolveNetworkOptions(args: NetworkOptions) {
  const config = await Config.global()
  const portExplicitlySet = process.argv.includes("--port")
  const hostnameExplicitlySet = process.argv.includes("--hostname")
  const mdnsExplicitlySet = process.argv.includes("--mdns")
  const mdnsDomainExplicitlySet = process.argv.includes("--mdns-domain")
  const corsExplicitlySet = process.argv.includes("--cors")

  const mdns = mdnsExplicitlySet ? args.mdns : (config?.server?.mdns ?? args.mdns)
  const mdnsDomain = mdnsDomainExplicitlySet ? args["mdns-domain"] : (config?.server?.mdnsDomain ?? args["mdns-domain"])
  const port = portExplicitlySet ? args.port : (config?.server?.port ?? args.port)
  const hostname = hostnameExplicitlySet
    ? args.hostname
    : mdns && !config?.server?.hostname
      ? "0.0.0.0"
      : (config?.server?.hostname ?? args.hostname)
  const configCors = config?.server?.cors ?? []
  const argsCors = Array.isArray(args.cors) ? args.cors : args.cors ? [args.cors] : []
  const cors = [...configCors, ...argsCors]

  return { hostname, port, mdns, mdnsDomain, cors }
}

// Is a healthy CyberStrike server already listening here? Lets `cyberstrike` (TUI) and `cyberstrike web`
// attach to / reuse an existing local backend instead of silently starting a SECOND one — two backends
// would split in-memory state (RoleQueue, SpawnedProfiles, Bus, Server.url for hackbrowser) over one
// shared DB, which is the "backends get mixed up" confusion. GET /global/health identifies a CyberStrike
// server specifically (healthy:true + version); loopback is exempt from the password gate, so no auth is
// needed for the local probe. Lives here (not in server.ts) so the TUI main thread need not import the
// heavy server module. Best-effort: any error / non-CyberStrike response means "not running".
export async function probeServer(
  port: number,
  hostname: string,
): Promise<{ running: boolean; url: string; version?: string }> {
  const host = hostname === "0.0.0.0" || hostname === "::" ? "127.0.0.1" : hostname
  const url = `http://${host}:${port}`
  try {
    const res = await fetch(`${url}/global/health`, { signal: AbortSignal.timeout(600) })
    if (!res.ok) return { running: false, url }
    const body = (await res.json().catch(() => undefined)) as { healthy?: boolean; version?: string } | undefined
    if (body?.healthy === true) return { running: true, url, version: body.version }
    return { running: false, url }
  } catch {
    return { running: false, url }
  }
}
