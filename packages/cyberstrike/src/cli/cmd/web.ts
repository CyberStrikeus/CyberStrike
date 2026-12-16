import { Server } from "../../server/server"
import { UI } from "../ui"
import { cmd } from "./cmd"
import { withNetworkOptions, resolveNetworkOptions, probeServer } from "../network"
import { Flag } from "../../flag/flag"
import { Instance } from "../../project/instance"
import { Log } from "@/util/log"
import open from "open"
import { networkInterfaces } from "os"

function getNetworkIPs() {
  const nets = networkInterfaces()
  const results: string[] = []

  for (const name of Object.keys(nets)) {
    const net = nets[name]
    if (!net) continue

    for (const netInfo of net) {
      // Skip internal and non-IPv4 addresses
      if (netInfo.internal || netInfo.family !== "IPv4") continue

      // Skip Docker bridge networks (typically 172.x.x.x)
      if (netInfo.address.startsWith("172.")) continue

      results.push(netInfo.address)
    }
  }

  return results
}

export const WebCommand = cmd({
  command: "web",
  builder: (yargs) =>
    withNetworkOptions(yargs)
      .option("open", {
        type: "boolean",
        default: true,
        describe: "Open the web interface in the default browser. Use --no-open for embedded/desktop hosts that load the UI themselves.",
      })
      .option("new-backend", {
        type: "boolean",
        default: false,
        describe: "Always start a fresh backend even if one is already running on the port (default: reuse the running one). Use for deliberate isolation.",
      }),
  describe: "start cyberstrike server and open web interface",
  handler: async (args) => {
    const opts = await resolveNetworkOptions(args)

    // Reuse an existing local backend instead of silently starting a second one on a fallback port:
    // two backends split in-memory state (RoleQueue, SpawnedProfiles, Bus, Server.url for hackbrowser)
    // over one shared DB — the "backends get mixed up" confusion. Loopback only (remote binds are
    // intentionally separate); --new-backend forces a fresh one. Done before the password check since
    // reusing starts no server, so the server-startup password guard does not apply.
    const loopback = opts.hostname === "127.0.0.1" || opts.hostname === "localhost"
    if (loopback && !args["new-backend"]) {
      const existing = await probeServer(opts.port, opts.hostname)
      if (existing.running) {
        UI.empty()
        UI.println(UI.logo("  "))
        UI.empty()
        UI.println(
          UI.Style.TEXT_INFO_BOLD + "  Reusing server on  ",
          UI.Style.TEXT_NORMAL,
          `:${opts.port}${existing.version ? ` (v${existing.version})` : ""} — not starting a second backend (--new-backend to override)`,
        )
        UI.println(UI.Style.TEXT_INFO_BOLD + "  Web interface:    ", UI.Style.TEXT_NORMAL, existing.url)
        if (args.open !== false) open(existing.url).catch(() => {})
        return
      }
    }

    if (!Flag.CYBERSTRIKE_SERVER_PASSWORD) {
      UI.println(
        UI.Style.TEXT_DANGER_BOLD +
          "!  " +
          "CYBERSTRIKE_SERVER_PASSWORD is required. Set it with: export CYBERSTRIKE_SERVER_PASSWORD=yourpassword",
      )
      process.exit(1)
    }
    const server = Server.listen(opts)

    // Eagerly register the working directory as a project so a fresh install lands on a
    // ready project on first load. Otherwise the project is only created lazily on the first
    // request that needs it, so a client that lists projects before that sees none and
    // dead-ends into the empty "Open project" picker. Same behavior locally and on the appliance.
    await Instance.provide({ directory: process.cwd(), fn: () => {} }).catch((error) =>
      Log.Default.warn("default project registration failed", { error }),
    )

    UI.empty()
    UI.println(UI.logo("  "))
    UI.empty()

    if (opts.hostname === "0.0.0.0") {
      // Show localhost for local access
      const localhostUrl = `http://localhost:${server.port}`
      UI.println(UI.Style.TEXT_INFO_BOLD + "  Local access:      ", UI.Style.TEXT_NORMAL, localhostUrl)

      // Show network IPs for remote access
      const networkIPs = getNetworkIPs()
      if (networkIPs.length > 0) {
        for (const ip of networkIPs) {
          UI.println(
            UI.Style.TEXT_INFO_BOLD + "  Network access:    ",
            UI.Style.TEXT_NORMAL,
            `http://${ip}:${server.port}`,
          )
        }
      }

      if (opts.mdns) {
        UI.println(
          UI.Style.TEXT_INFO_BOLD + "  mDNS:              ",
          UI.Style.TEXT_NORMAL,
          `${opts.mdnsDomain}:${server.port}`,
        )
      }

      // Open localhost in browser (unless the host embeds the UI, e.g. the desktop shell)
      if (args.open !== false) open(localhostUrl.toString()).catch(() => {})
    } else {
      const displayUrl = server.url.toString()
      UI.println(UI.Style.TEXT_INFO_BOLD + "  Web interface:    ", UI.Style.TEXT_NORMAL, displayUrl)
      if (args.open !== false) open(displayUrl).catch(() => {})
    }

    await new Promise(() => {})
    await server.stop()
  },
})
