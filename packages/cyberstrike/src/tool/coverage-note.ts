import z from "zod"
import { Tool } from "./tool"
import { CoverageNote } from "../session/coverage-note"
import { Session } from "../session"
import { Todo } from "../session/todo"
import { SkillUse } from "../session/web/skill-use"
import { WebInspect } from "../session/web/web-inspect"
import { resolveProvider } from "@/cloud/provider-registry"
import { SkillCoverage } from "../inspection/skill-coverage"
import { SkillIndex } from "../skill/index-engine"
import { SkillDispatchLog } from "../inspection/skill-dispatch-log"

// The set of web WSTG specialist agent names — the hypothesis gate applies only to them (other domains'
// specialists keep their own flow). Cached; the web provider registers these.
let webAgents: Promise<Set<string>> | undefined
function webSpecialists(): Promise<Set<string>> {
  if (!webAgents)
    webAgents = resolveProvider("web").then((p) => new Set(Object.values(p?.specialistClasses?.() ?? {})))
  return webAgents
}

// Code-enforced hypothesis loop (#87). A specialist may not close a cell with a coverage note until it has
// (1) PULLED its category's skills (search/load) to build its base checklist, and (2) actually worked an
// explicit hypothesis todo list. Pure + testable. Returns a refusal message, or undefined to allow.
export function hypothesisGate(todos: { status: string }[], pulledSkills: boolean): string | undefined {
  if (!pulledSkills)
    return (
      "Refused: FIRST pull your category's skills — `skill search --category <your class>` (e.g. injection, " +
      "authorization, authentication, session-management, config-deployment) — and create a todo from each " +
      "relevant skill and its sub-checks. That is your base WSTG checklist. Strong testers also search for " +
      "further skills; every tester must do at least this before recording coverage."
    )
  if (todos.length === 0)
    return (
      "Refused: write your hypotheses for this endpoint as a todo list (todowrite) and work them BEFORE " +
      "recording coverage. The todo list is your tested-hypothesis checklist — a coverage note with no worked " +
      "hypotheses is a false record. Create one todo per thing you will test, work each, then record coverage."
    )
  const open = todos.filter((t) => t.status === "pending" || t.status === "in_progress").length
  if (open > 0)
    return (
      `Refused: ${open} todo(s) are still open — untested hypotheses. Work each one (or cancel it with a reason) ` +
      "and mark it completed, then re-check whether your tests revealed any NEW in-class hypotheses to add. " +
      "Record coverage only once every todo is resolved."
    )
  return undefined
}

export const RecordCoverageNoteTool = Tool.define("record_coverage_note", {
  description:
    "Record what you tested so it is not re-tested. Call this AFTER you finish testing a CLASS of issue, " +
    "for BOTH outcomes (found or clean — a clean result is just as important to record). Declare the SCOPE " +
    "you tested at:\n" +
    '- `scope: "wide"` — the verdict is a property of the whole deployment/account/host, not one specific ' +
    "asset. Set `asset` to the deployment-wide identifier. Recorded ONCE and applied to every later asset " +
    "under it — do NOT re-test it per asset.\n" +
    '- `scope: "local"` — specific to this one asset (a single endpoint, resource, or service). Set `asset` ' +
    "to that asset's identifier.\n" +
    "Make a SEPARATE call for EACH distinct asset you tested — never describe two assets in one note. " +
    "The note's existence marks that cell tested. Actual findings still go via report_vulnerability; this is " +
    "the 'what was tested' memory, not a finding. Record a note only AFTER you have actually run tests for " +
    "this class and reached a verdict from the results — not from reading captured data. This note makes " +
    "later checks SKIP this class, so a verdict you guessed without testing can hide a real issue. (Your " +
    "domain-specific guidance for what counts as wide vs local, and how to format the asset, is in your own instructions.)",
  parameters: z.object({
    asset: z
      .string()
      .describe(
        "The scope identifier you tested at — copy it verbatim from your task context where shown. For " +
          "scope=wide use the deployment-wide id; for scope=local use the specific asset's id. (Examples by " +
          "domain: a web origin or endpoint, a cloud account or resource id, a host or host:port service.)",
      ),
    class: z
      .string()
      .describe(
        "The class of issue you tested (e.g. authn-crypto, idor, injection, iam-misconfig, weak-tls — whatever fits your domain).",
      ),
    scope: z
      .enum(["wide", "local"])
      .describe(
        '"wide" if the verdict applies to the whole deployment/account/host; "local" if it is specific to ' +
          "this one asset. You decide based on what you actually tested.",
      ),
    note: z
      .string()
      .describe(
        "A SHORT, simple summary of the tests you ACTUALLY RAN and the verdict they produced — a couple of lines, like a quick note, " +
          "NOT a full report (detailed evidence belongs in report_vulnerability). This note gets injected into " +
          "later agents' prompts on every request, so keep it brief: techniques tried · result · key gap.",
      ),
    request_id: z.string().optional().describe("Optional: the request/target id you were testing, for traceability."),
    skill: z
      .string()
      .optional()
      .describe(
        "The skill-driven FLOOR unit you are closing: the exact skill name from your MANDATORY checklist " +
          "(e.g. broken-access-control, xss-cross-site-scripting). Set this for EACH checklist skill+asset " +
          "you work — it marks that floor unit covered. A unit you never record stays outstanding and is " +
          "re-dispatched until done, so coverage reflects what you ACTUALLY tested, not that you stopped.",
      ),
  }),
  async execute(params, ctx) {
    // Hypothesis gate: web specialists must work a todo list of hypotheses before closing a cell.
    if ((await webSpecialists()).has(ctx.agent)) {
      const refusal = hypothesisGate(Todo.get(ctx.sessionID), SkillUse.has(ctx.sessionID))
      if (refusal)
        return {
          title: "record_coverage_note — refused",
          output: refusal,
          metadata: { asset: params.asset, class: params.class, scope: params.scope, id: "" },
        }
    }
    const rec = CoverageNote.record({
      sessionID: Session.root(ctx.sessionID),
      asset: params.asset,
      class: params.class,
      scope: params.scope,
      note: params.note,
      testedBy: ctx.agent,
      requestID: params.request_id,
    })
    // Testing this request's endpoint closes any pending retests queued for it, so the
    // retest queue drains as coverage accrues (deterministic completion, plan A).
    if (params.request_id) WebInspect.completeForRequest(Session.root(ctx.sessionID), params.request_id)
    // Skill-driven floor completeness (#94/#13): mark THIS floor unit covered in skill_coverage — keyed
    // by (skill, target), so coverage counts only units the agent actually recorded, not a blanket
    // on-completion mark. Units never recorded stay outstanding → re-dispatched. Skill's category comes
    // from the index; skipped silently if the skill isn't an indexed floor skill (plain CoverageNote only).
    if (params.skill) {
      const cat = SkillIndex.get(params.skill)?.category
      if (cat) {
        const root = Session.root(ctx.sessionID)
        SkillCoverage.record(
          root,
          { skill: params.skill, category: cat, scope: params.scope === "wide" ? "host" : "endpoint", target: params.asset, host: params.asset },
          "tested",
          { by: ctx.agent, outcome: params.note?.slice(0, 200) },
        )
        SkillDispatchLog.record(root, "coverage", { category: cat, skill: params.skill, target: params.asset, scope: params.scope, by: ctx.agent })
      }
    }
    return {
      title: `Coverage: ${params.class} @ ${params.asset} (${params.scope})`,
      output: `Recorded — ${params.class} on ${params.asset} can be skipped${params.scope === "wide" ? " across this origin" : ""}. (${rec.id})`,
      metadata: { asset: params.asset, class: params.class, scope: params.scope, id: rec.id },
    }
  },
})

export const GetCoverageNotesTool = Tool.define("get_coverage_notes", {
  description:
    "Look up what has already been tested (coverage notes), to answer 'what was done?' or to avoid repeating " +
    "work. Results are paginated (max 20 per call). Filter by `scope` (wide = deployment/account/host-wide; " +
    "local = per-asset) and/or `asset`. The wide notes relevant to your current scope are already auto-injected " +
    "into your prompt — use this only when you need more (the full list, a specific asset, or local notes).",
  parameters: z.object({
    scope: z
      .enum(["wide", "local"])
      .optional()
      .describe("Filter to wide (deployment-wide) or local (per-asset) notes."),
    asset: z.string().optional().describe("Filter to one asset identifier."),
    offset: z.number().optional().describe("Pagination offset (default 0). Add 20 to page forward."),
  }),
  async execute(params, ctx) {
    const page = CoverageNote.query({
      sessionID: Session.root(ctx.sessionID),
      scope: params.scope,
      asset: params.asset,
      offset: params.offset,
    })
    const shown = page.offset + page.notes.length
    const more = shown < page.total
    const lines = page.notes.map((n) => `- [${n.scope}/${n.class}] ${n.asset}: ${n.note}`)
    const header = `Coverage notes ${page.offset + 1}–${shown} of ${page.total}${params.scope ? ` (scope=${params.scope})` : ""}${params.asset ? ` (asset=${params.asset})` : ""}`
    const footer = more ? `\n… more — call again with offset: ${shown}` : ""
    return {
      title: `Coverage notes (${page.total})`,
      output: page.total === 0 ? "No coverage notes recorded yet." : `${header}\n${lines.join("\n")}${footer}`,
      metadata: { total: page.total, offset: page.offset, returned: page.notes.length, more },
    }
  },
})
