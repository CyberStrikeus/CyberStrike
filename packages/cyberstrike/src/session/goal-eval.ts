import { streamText, tool } from "ai"
import z from "zod"
import { Provider } from "../provider/provider"
import { ProviderTransform } from "../provider/transform"
import type { MessageV2 } from "./message-v2"

const MAX_TRANSCRIPT_CHARS = 24_000
const MAX_TOOL_OUTPUT_CHARS = 2_000
const MAX_TEXT_CHARS = 8_000

export const VerdictSchema = z.object({
  verdict: z.enum(["met", "not_met", "impossible", "limited"]),
  reason: z.string().describe("Short explanation citing evidence from the transcript"),
})
export type Verdict = z.infer<typeof VerdictSchema>

export const SYSTEM_PROMPT = [
  "You are an impartial completion evaluator for an autonomous agent working toward a goal.",
  "You receive the goal's completion condition and a transcript of the conversation so far.",
  "Decide whether the condition is demonstrably satisfied based ONLY on evidence in the transcript.",
  "",
  "Rules:",
  "- Judge the condition literally and strictly. Prefer not_met when evidence is missing or ambiguous.",
  "- Do not assume work that is not shown in the transcript. Do not perform the work yourself.",
  "- Tool calls and their outputs in the transcript are valid evidence (for example test results, build logs, file contents).",
  "- Verdicts:",
  "  - met: the condition is clearly satisfied, and any stop/limit clause in the condition has not been exceeded.",
  "  - not_met: the condition is not yet satisfied, or there is insufficient evidence that it is.",
  "  - impossible: the condition cannot possibly be satisfied (contradictory, permanently blocked, or unattainable); only use when the transcript shows this.",
  "  - limited: the condition itself includes a stop/limit rule (for example 'or stop after 20 turns') that has been reached, so the goal should end even if the condition is not achieved.",
  "- reason: one or two concise sentences. For not_met, state exactly what is missing or what the agent should do next. For met/impossible/limited, cite the key evidence.",
  "",
  "Call evaluate_goal exactly once with your verdict and reason. Do not call any other tools.",
].join("\n")

function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  return text.slice(0, max) + "\n...[truncated]"
}

function errorMessage(info: MessageV2.Info): string | undefined {
  if (info.role !== "assistant" || !info.error) return undefined
  const data = (info.error as { data?: { message?: unknown } }).data
  if (typeof data?.message === "string" && data.message) return data.message
  return info.error.name
}

function formatMessage(message: MessageV2.WithParts): string | undefined {
  const { info, parts } = message

  if (info.role === "user") {
    const lines: string[] = []
    for (const part of parts) {
      if (part.type === "text" && !part.ignored && part.text.trim()) {
        lines.push(truncate(part.text.trim(), MAX_TEXT_CHARS))
      }
      if (part.type === "file") {
        lines.push(`[file: ${part.filename}]`)
      }
    }
    if (lines.length === 0) return undefined
    return `[User]\n${lines.join("\n")}`
  }

  const lines: string[] = []
  const error = errorMessage(info)
  if (error) lines.push(`[assistant error: ${error}]`)

  for (const part of parts) {
    if (part.type === "text" && part.text.trim()) {
      lines.push(truncate(part.text.trim(), MAX_TEXT_CHARS))
    }
    if (part.type === "tool") {
      const input = truncate(JSON.stringify(part.state.input), MAX_TOOL_OUTPUT_CHARS)
      const result =
        part.state.status === "completed"
          ? `\n  output: ${truncate(part.state.output, MAX_TOOL_OUTPUT_CHARS)}`
          : part.state.status === "error"
            ? `\n  error: ${truncate(part.state.error, MAX_TOOL_OUTPUT_CHARS)}`
            : `\n  (${part.state.status})`
      lines.push(`[Tool ${part.tool}] ${input}${result}`)
    }
  }

  if (lines.length === 0) return undefined
  return `[Assistant]\n${lines.join("\n")}`
}

export function buildTranscript(messages: MessageV2.WithParts[], limit = MAX_TRANSCRIPT_CHARS): string {
  const blocks: string[] = []
  for (const message of messages) {
    const block = formatMessage(message)
    if (block) blocks.push(block)
  }

  const result: string[] = []
  let total = 0
  for (let i = blocks.length - 1; i >= 0; i--) {
    const block = blocks[i]!
    if (total + block.length > limit) {
      if (result.length === 0) result.unshift(truncate(block, limit))
      else result.unshift("[Earlier conversation omitted]")
      break
    }
    result.unshift(block)
    total += block.length + 2
  }

  return result.join("\n\n") || "(no conversation yet)"
}

export function buildUserMessage(input: {
  condition: string
  transcript: string
  turns?: number
  maxTurns?: number
}): string {
  const progress =
    input.turns !== undefined && input.maxTurns !== undefined
      ? `Turns evaluated so far: ${input.turns}/${input.maxTurns}\n\n`
      : ""
  return [
    "Completion condition:",
    input.condition,
    "",
    `${progress}Conversation transcript (chronological, most recent last):`,
    input.transcript,
    "",
    "Evaluate whether the completion condition is met. Call evaluate_goal exactly once.",
  ].join("\n")
}

export type EvaluateInput = {
  condition: string
  messages: MessageV2.WithParts[]
  providerID: string
  modelID: string
  abort: AbortSignal
  turns?: number
  maxTurns?: number
}

export async function evaluate(input: EvaluateInput): Promise<Verdict> {
  const small = await Provider.getSmallModel(input.providerID).catch(() => undefined)
  const model = small ?? (await Provider.getModel(input.providerID, input.modelID))
  const language = await Provider.getLanguage(model)

  // Forced tool call (not generateObject/json mode): works uniformly across
  // providers, including subscription/OAuth models that ignore responseFormat.
  // Streaming is required by Anthropic for large max_tokens ceilings and lets
  // reasoning small models spend hidden reasoning before emitting the call.
  const result = streamText({
    model: language,
    temperature: 0,
    maxOutputTokens: ProviderTransform.maxOutputTokens(model),
    providerOptions: ProviderTransform.providerOptions(model, ProviderTransform.smallOptions(model)),
    tools: {
      evaluate_goal: tool({
        description: "Report whether the goal's completion condition is met, with a short reason.",
        inputSchema: VerdictSchema,
      }),
    },
    toolChoice: "required",
    abortSignal: input.abort,
    maxRetries: 1,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      {
        role: "user",
        content: buildUserMessage({
          condition: input.condition,
          transcript: buildTranscript(input.messages),
          turns: input.turns,
          maxTurns: input.maxTurns,
        }),
      },
    ],
    onError: () => {},
  })

  for await (const part of result.fullStream) {
    if (part.type === "error") throw part.error
  }

  const toolCalls = await result.toolCalls
  const call = toolCalls.find((c) => c.toolName === "evaluate_goal")
  if (!call) throw new Error("goal evaluator did not return an evaluate_goal tool call")
  const parsed = VerdictSchema.safeParse(call.input)
  if (!parsed.success) throw new Error(`goal evaluator returned malformed verdict: ${parsed.error.message}`)
  return parsed.data
}
