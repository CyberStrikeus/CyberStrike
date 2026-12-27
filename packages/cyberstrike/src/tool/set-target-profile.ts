import z from "zod"
import { Tool } from "./tool"
import { TargetProfile } from "../inspection/target-profile"

export const SetTargetProfileTool = Tool.define("set_target_profile", {
  description:
    "Record the engagement's target intelligence profile — what this application IS and the business-logic to expect. Call this ONCE, after reviewing the captured traffic (pages, navigation/menus, flows, tech), as the output of the profiling pass. The profile is injected into every specialist's brief so each hunt is grounded in the app's real purpose, not just its endpoint shapes. Base every field on evidence in the traffic; leave a field out rather than guessing.",
  parameters: z.object({
    domain: z.string().optional().describe("Primary host/domain this profile is about"),
    company: z
      .string()
      .optional()
      .describe("The organization behind the application, as far as the traffic/branding reveals"),
    app_type: z
      .string()
      .optional()
      .describe('What kind of application this is, e.g. "fund-management portal", "B2B SaaS admin console", "e-commerce checkout"'),
    summary: z
      .string()
      .optional()
      .describe("One short paragraph, plain language: what this application does and who uses it"),
    functions: z
      .array(z.string())
      .optional()
      .describe("Primary user-facing functions inferred from the menus/navigation/flows (e.g. 'transfer funds', 'approve invoices', 'manage users')"),
    hypotheses: z
      .array(z.string())
      .optional()
      .describe("Business-logic abuse hypotheses the specialists should test first (e.g. 'can a viewer-role approve their own payment?', 'is the fund-transfer amount validated server-side?')"),
    sensitive_areas: z
      .array(z.string())
      .optional()
      .describe("Areas handling money, PII, or privileged actions that deserve the most scrutiny"),
    confidence: z.enum(["high", "medium", "low"]).optional().describe("Overall confidence in this profile given the traffic seen"),
  }),
  async execute(params, ctx) {
    TargetProfile.set(ctx.sessionID, {
      domain: params.domain,
      company: params.company,
      appType: params.app_type,
      summary: params.summary,
      functions: params.functions,
      hypotheses: params.hypotheses,
      sensitiveAreas: params.sensitive_areas,
      confidence: params.confidence,
      builtBy: ctx.agent,
    })
    const counts = [
      params.functions?.length ? `${params.functions.length} functions` : undefined,
      params.hypotheses?.length ? `${params.hypotheses.length} hypotheses` : undefined,
      params.sensitive_areas?.length ? `${params.sensitive_areas.length} sensitive areas` : undefined,
    ].filter(Boolean)
    return {
      title: `Target profile recorded${params.company ? `: ${params.company}` : ""}`,
      output: [
        `Profile stored for the engagement.`,
        params.app_type ? `Type: ${params.app_type}` : undefined,
        counts.length ? `Captured: ${counts.join(", ")}` : undefined,
        `It is now injected into every specialist's dispatch brief.`,
      ]
        .filter(Boolean)
        .join("\n"),
      metadata: {
        functions: params.functions?.length ?? 0,
        hypotheses: params.hypotheses?.length ?? 0,
        sensitiveAreas: params.sensitive_areas?.length ?? 0,
      },
    }
  },
})
