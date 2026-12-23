import type { InspectionRouter, InspectionTarget, Evidence } from "@cyberstrike-io/plugin"
import { resolveProvider } from "@/cloud/provider-registry"
import type { SpecialistClass } from "@/session/web/signal/types"
import { TechPlaybook } from "@/session/web/signal/tech-playbook"
import { SignalPlaybook } from "@/session/web/signal/signal-playbook"

const INJECTABLE_PATH = /(?:query|search|filter|report|export|run|sql|graphql|lookup|find|template|command|exec|columns|connection)/i

function isInjectionSurface(target: InspectionTarget): boolean {
  const method = ((target.meta.method as string) ?? "GET").toUpperCase()
  if (method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE") return true
  return INJECTABLE_PATH.test(target.label)
}

let classMapPromise: Promise<Record<string, string>> | undefined
// Sync snapshot of the resolved class→agent map. resolve() (async) runs just before prompt() (sync) in
// the dispatch loop, so by the time prompt() needs it to focus the brief per specialist, it is set.
let classMapValue: Record<string, string> | undefined
function classMap(): Promise<Record<string, string>> {
  if (!classMapPromise)
    classMapPromise = resolveProvider("web").then((p) => {
      classMapValue = p?.specialistClasses?.() ?? {}
      return classMapValue
    })
  return classMapPromise
}

async function agentForClass(cls: SpecialistClass): Promise<string | undefined> {
  return (await classMap())[cls]
}

// Skill-driven dispatch (#94) resolves a category (a SpecialistClass slug carried on the skill) → agent
// through the SAME provider class→agent map the signal router uses, so both paths agree on ownership.
export function resolveSpecialistAgent(category: string): Promise<string | undefined> {
  return agentForClass(category as SpecialistClass)
}

// Every WSTG category that resolves to a specialist agent (#94): the skill-driven runner dispatches each
// at least once per session so every angle hunts the traffic, even a category with no floor skill yet.
export async function allSpecialistCategories(): Promise<string[]> {
  return Object.keys(await classMap())
}

export class WebInspectionRouter implements InspectionRouter {
  async resolve(target: InspectionTarget, evidence: Evidence[]): Promise<string[]> {
    const agents = new Set<string>()
    for (const ev of evidence) {
      if (ev.type === "signal") {
        const owner = ev.value.includes(":") ? (ev.value.split(":")[1] as SpecialistClass) : undefined
        const a = owner ? await agentForClass(owner) : undefined
        if (a) agents.add(a)
      }
      if (ev.type === "credential" || ev.type === "role") {
        const authz = await agentForClass("authorization")
        if (authz) agents.add(authz)
        else { /* classMap should always resolve authorization now */ }
      }
      if (ev.type === "object_value") {
        const authz = await agentForClass("authorization")
        if (authz) agents.add(authz)
      }
    }
    if (isInjectionSurface(target)) {
      const iv = await agentForClass("input-validation")
      if (iv) agents.add(iv)
    }
    return [...agents]
  }

  prompt(target: InspectionTarget, evidence: Evidence[], agent: string): string {
    const ep = target.meta.method ? `${target.meta.method} ${target.label}` : target.label
    const lines = [`Inspect the endpoint \`${ep}\` using the newly-discovered context below.`, ""]
    const byType: Record<string, string[]> = {}
    for (const ev of evidence) {
      const list = byType[ev.type] ?? []
      list.push(ev.value)
      byType[ev.type] = list
    }
    if (byType.credential?.length) lines.push(`- Credentials now available: ${byType.credential.join(", ")}`)
    if (byType.role?.length) lines.push(`- Roles discovered: ${byType.role.join(", ")}`)
    if (byType.object_value?.length) lines.push(`- Object values to try: ${byType.object_value.join(", ")}`)

    // Focus the brief on THIS specialist's OWN signals. Each signal was routed to its owner class
    // (resolve), so the input-validation agent is not handed the access-control signal etc. A signal
    // value is `category:owner[:ruleId|:slug]`, and each carries the request that fired it + a short
    // matched snippet (improvements ①②③) so the brief anchors to the real finding, not a template.
    // Keep those whose owner resolves to this agent. If the class→agent map isn't ready yet (prompt
    // before resolve), fall back to showing all — never hide.
    const map = classMapValue
    const signals = evidence.filter((e) => e.type === "signal")
    const parsed = signals.map((e) => {
      const parts = e.value.split(":")
      return { category: parts[0] ?? e.value, owner: parts[1], ruleId: parts[2], requestId: e.requestId, detail: e.detail, raw: e.value }
    })
    const own = map ? parsed.filter((s) => s.owner && map[s.owner] === agent) : parsed
    if (own.length) {
      lines.push("", "## Your signals on this endpoint — the engine already detected these; confirm each, then look for more", "")
      own.forEach((s, i) => {
        const dir = SignalPlaybook.directive(s.category)
        const rule = s.ruleId && s.category !== "technology" ? ` \`${s.ruleId}\`` : ""
        lines.push(`${i + 1}. [${s.category}]${rule}`)
        if (s.detail) lines.push(`   → Engine lead${s.requestId ? ` (start from request \`${s.requestId}\`)` : ""}: "${s.detail}"`)
        else if (s.requestId) lines.push(`   → Engine lead: start from the flagged request \`${s.requestId}\`.`)
        if (dir) lines.push(`   → ${dir}`)
        lines.push("   → Create a todo for this signal, confirm it from the lead above, then add_intel for what you find.")
      })
      lines.push(
        "",
        "After confirming every signal above: stay in YOUR domain and reason about this endpoint and the",
        "detected stack below — form ANY further hypotheses they suggest (not only the signals), add each as a",
        "todo, and test it. Re-check for new hypotheses until none remain, then close the task. Other domains",
        "(misconfiguration, access-control, …) are handled by their own dispatches — do not cross into them.",
      )
    }

    // The detected stack, surfaced to EVERY specialist (named, so payloads/checks are tailored to it) +
    // the stack-specific TechPlaybook cases. Technology signals carry their stack slug as the 3rd segment.
    const techSlugs = signals
      .filter((e) => e.value.startsWith("technology:"))
      .map((e) => e.value.split(":")[2])
      .filter((t): t is string => !!t)
    if (techSlugs.length) {
      lines.push("", `## Detected stack: ${[...new Set(techSlugs)].join(", ")}`, "Tailor your payloads and test cases to this stack.")
      const playbook = TechPlaybook.render(techSlugs)
      if (playbook) lines.push("", "Stack-specific test cases:", playbook)
    }

    if ((agent.includes("input-validation") || agent.includes("injection")) && isInjectionSurface(target)) {
      lines.push(
        "",
        "## Injection surface — discover parameters before fuzzing:",
        "- The captured request body/query may have empty or minimal params. Do NOT stop there.",
        "- Enumerate the real parameter set: replay sibling requests, and pull the schema from any",
        "  filter-options / table-columns / connection / saved-view / query-template endpoints seen.",
        "- Then inject SQL / NoSQL / command / template payloads into EVERY discovered parameter AND",
        "  into identifier fields (query_template_id, view/column/table names, filter fragments).",
        "- Use http_replay error-canary + boolean/time-based differential to confirm, not just 200s.",
      )
    }
    lines.push(
      "",
      "Call web_get_session_context first for the full credential/observation context, then use http_replay (compare / sweep) to test. Record a coverage note or report a finding when done.",
    )
    return lines.join("\n")
  }
}
