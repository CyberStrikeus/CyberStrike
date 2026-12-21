// get_intel — the PULL half of the inter-agent intelligence layer (#88). Specialists are dispatched with
// INDEPENDENT contexts (one per endpoint/signal), so intel is how a discovery crosses between them.
// add_intel writes it; this reads it, so an agent can build on what others already found instead of
// rediscovering it.

import z from "zod"
import { Tool } from "./tool"
import { Session } from "../session"
import { Intel } from "../methodology/intel"

const DESCRIPTION = `Pull intelligence other agents recorded on this engagement (via add_intel) — discovered endpoints, credentials, parameters, technologies, and cross-class vulnerability hints.

Call it BEFORE you start testing so you build on prior work instead of rediscovering it, and when you need to check what is known about an asset. Filter to narrow the result:
- \`asset\` — only intel about this endpoint/host/URL.
- \`target_class\` — only hints routed to a specialist class (the tag add_intel sets, e.g. \`ssrf\`, \`idor\`) — use YOUR class to pick up hints left for you.
- \`type\` — only this intel type.`

export const GetIntelTool = Tool.define("get_intel", {
  description: DESCRIPTION,
  parameters: z.object({
    asset: z.string().optional().describe("Only intel about this target (domain / host / URL). Omit for all."),
    target_class: z
      .string()
      .optional()
      .describe("Only hints routed to this specialist class (matches the `target:<class>` tag). Use your own class to collect hints left for you."),
    type: z.string().optional().describe("Only intel of this type."),
  }),
  async execute(args, ctx) {
    const sessionID = Session.root(ctx.sessionID)
    const entries = Intel.query(sessionID, { asset: args.asset, targetClass: args.target_class, type: args.type })
    if (entries.length === 0) {
      return { title: "get_intel (0)", output: "No matching intel recorded yet.", metadata: { count: 0 } }
    }
    // Compact — this is injected into a turn; keep it to the fields a next agent acts on.
    const items = entries.slice(-50).map((e) => ({
      id: e.id,
      type: e.type,
      title: e.title,
      asset: e.asset,
      severity: e.severity,
      confidence: e.confidenceLevel,
      status: e.status,
      detail: e.detail?.slice(0, 240),
      chain: e.chainPotential,
      tags: e.tags,
    }))
    return {
      title: `get_intel (${items.length})`,
      output: JSON.stringify(items, null, 2),
      metadata: { count: items.length },
    }
  },
})
