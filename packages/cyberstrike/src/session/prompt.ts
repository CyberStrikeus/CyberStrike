import path from "path"
import os from "os"
import fs from "fs/promises"
import z from "zod"
import { Identifier } from "../id/id"
import { MessageV2 } from "./message-v2"
import { Log } from "../util/log"
import { SessionRevert } from "./revert"
import { Session } from "."
import { Agent } from "../agent/agent"
import { Provider } from "../provider/provider"
import { type Tool as AITool, tool, jsonSchema, type ToolCallOptions, asSchema } from "ai"
import type { JSONSchema7 } from "@ai-sdk/provider"
import { SessionCompaction } from "./compaction"
import { Goal } from "./goal"
import * as GoalEval from "./goal-eval"
import { Config } from "../config/config"
import { Instance } from "../project/instance"
import { Bus } from "../bus"
import { ProviderTransform } from "../provider/transform"
import { SystemPrompt } from "./system"
import { InstructionPrompt } from "./instruction"
import { Plugin } from "../plugin"
import BUILD_SWITCH from "../session/prompt/build-switch.txt"
import MAX_STEPS from "../session/prompt/max-steps.txt"
import { defer } from "../util/defer"
import { safeStringify } from "../util/safe-stringify"
import { ToolRegistry } from "../tool/registry"
import { LazyToolRegistry } from "../tool/lazy-registry"
import { MCP } from "../mcp"
import { LSP } from "../lsp"
import { ReadTool } from "../tool/read"
import { FileTime } from "../file/time"
import { Flag } from "../flag/flag"
import { Skill } from "../skill"
import { SkillContext } from "../skill/context"
import { ulid } from "ulid"
import { spawn } from "child_process"
import { Command } from "../command"
import { $, fileURLToPath, pathToFileURL } from "bun"
import { ConfigMarkdown } from "../config/markdown"
import { SessionSummary } from "./summary"
import { NamedError } from "@cyberstrike-io/util/error"
import { fn } from "@/util/fn"
import { SessionProcessor } from "./processor"
import { TaskTool } from "@/tool/task"
import { Tool } from "@/tool/tool"
import { PermissionNext } from "@/permission/next"
import { SessionStatus } from "./status"
import { LLM } from "./llm"
import { iife } from "@/util/iife"
import { Shell } from "@/shell/shell"
import { Truncate } from "@/tool/truncation"
import { Token } from "@/util/token"
import { MethodologyContext } from "@/methodology/context"
import { AgentPerformance } from "@/methodology/performance"
import { testerClass } from "@/tool/vuln-scope"
import { stopHackbrowser } from "@/tool/hackbrowser-launcher"
import { toolSig, READ_ONLY_TOOLS } from "./stuck/signals"
import { StuckDetector, DEFAULT_STUCK_CONFIG } from "./stuck/stuck-detector"
import { RepeatDetector } from "./stuck/repeat-detector"
import STUCK_WRAP_UP from "./prompt/stuck-wrap-up.txt"

// @ts-ignore
globalThis.AI_SDK_LOG_WARNINGS = false

const STRUCTURED_OUTPUT_DESCRIPTION = `Use this tool to return your final response in the requested structured format.

IMPORTANT:
- You MUST call this tool exactly once at the end of your response
- The input must be valid JSON matching the required schema
- Complete all necessary research and tool calls BEFORE calling this tool
- This tool provides your final answer - no further actions are taken after calling it`

const STRUCTURED_OUTPUT_SYSTEM_PROMPT = `IMPORTANT: The user has requested structured output. You MUST use the StructuredOutput tool to provide your final response. Do NOT respond with plain text - you MUST call the StructuredOutput tool with your answer formatted according to the schema.`

export namespace SessionPrompt {
  const log = Log.create({ service: "session.prompt" })

  const state = Instance.state(
    () => {
      const data: Record<
        string,
        {
          abort: AbortController
          callbacks: {
            resolve(input: MessageV2.WithParts): void
            reject(reason?: any): void
          }[]
        }
      > = {}
      return data
    },
    async (current) => {
      for (const item of Object.values(current)) {
        item.abort.abort()
      }
    },
  )

  export function assertNotBusy(sessionID: string) {
    const match = state()[sessionID]
    if (match) throw new Session.BusyError(sessionID)
  }

  export const PromptInput = z.object({
    sessionID: Identifier.schema("session"),
    messageID: Identifier.schema("message").optional(),
    model: z
      .object({
        providerID: z.string(),
        modelID: z.string(),
      })
      .optional(),
    agent: z.string().optional(),
    noReply: z.boolean().optional(),
    tools: z
      .record(z.string(), z.boolean())
      .optional()
      .describe(
        "@deprecated tools and permissions have been merged, you can set permissions on the session itself now",
      ),
    format: MessageV2.Format.optional(),
    system: z.string().optional(),
    variant: z.string().optional(),
    excludeHistory: z.boolean().optional(),
    parts: z.array(
      z.discriminatedUnion("type", [
        MessageV2.TextPart.omit({
          messageID: true,
          sessionID: true,
        })
          .partial({
            id: true,
          })
          .meta({
            ref: "TextPartInput",
          }),
        MessageV2.FilePart.omit({
          messageID: true,
          sessionID: true,
        })
          .partial({
            id: true,
          })
          .meta({
            ref: "FilePartInput",
          }),
        MessageV2.AgentPart.omit({
          messageID: true,
          sessionID: true,
        })
          .partial({
            id: true,
          })
          .meta({
            ref: "AgentPartInput",
          }),
        MessageV2.SubtaskPart.omit({
          messageID: true,
          sessionID: true,
        })
          .partial({
            id: true,
          })
          .meta({
            ref: "SubtaskPartInput",
          }),
      ]),
    ),
  })
  export type PromptInput = z.infer<typeof PromptInput>

  export const prompt = fn(PromptInput, async (input) => {
    const session = await Session.get(input.sessionID)
    await SessionRevert.cleanup(session)

    const message = await createUserMessage(input)
    await Session.touch(input.sessionID)

    // this is backwards compatibility for allowing `tools` to be specified when
    // prompting
    const permissions: PermissionNext.Ruleset = []
    for (const [tool, enabled] of Object.entries(input.tools ?? {})) {
      permissions.push({
        permission: tool,
        action: enabled ? "allow" : "deny",
        pattern: "*",
      })
    }
    if (permissions.length > 0) {
      session.permission = permissions
      await Session.setPermission({ sessionID: session.id, permission: permissions })
    }

    if (input.noReply === true) {
      return message
    }

    return loop({ sessionID: input.sessionID })
  })

  export async function resolvePromptParts(template: string): Promise<PromptInput["parts"]> {
    const parts: PromptInput["parts"] = [
      {
        type: "text",
        text: template,
      },
    ]
    const files = ConfigMarkdown.files(template)
    const seen = new Set<string>()
    await Promise.all(
      files.map(async (match) => {
        const name = match[1]
        if (seen.has(name)) return
        seen.add(name)
        const filepath = name.startsWith("~/")
          ? path.join(os.homedir(), name.slice(2))
          : path.resolve(Instance.worktree, name)

        const stats = await fs.stat(filepath).catch(() => undefined)
        if (!stats) {
          const agent = await Agent.get(name)
          if (agent) {
            parts.push({
              type: "agent",
              name: agent.name,
            })
          }
          return
        }

        if (stats.isDirectory()) {
          parts.push({
            type: "file",
            url: pathToFileURL(filepath).href,
            filename: name,
            mime: "application/x-directory",
          })
          return
        }

        parts.push({
          type: "file",
          url: pathToFileURL(filepath).href,
          filename: name,
          mime: "text/plain",
        })
      }),
    )
    return parts
  }

  function start(sessionID: string) {
    const s = state()
    if (s[sessionID]) return
    const controller = new AbortController()
    s[sessionID] = {
      abort: controller,
      callbacks: [],
    }
    return controller.signal
  }

  function resume(sessionID: string) {
    const s = state()
    if (!s[sessionID]) return

    return s[sessionID].abort.signal
  }

  // stopCrawl defaults to FALSE: a bare cancel() is the loop/prompt turn-end
  // cleanup (fired by the two defer()s below and by child-session teardown),
  // and a background hackbrowser crawl must SURVIVE those turn boundaries so it
  // can run to its own maxPages / empty queue. Only a genuine teardown — the
  // user pressing Esc (/abort route) or the session being deleted — passes
  // stopCrawl:true. Previously this always stopped the crawl, so every turn end
  // killed the crawl after ~3 pages (see hackbrowser crawl-lifetime fix).
  export function cancel(sessionID: string, opts?: { stopCrawl?: boolean }) {
    log.info("cancel", { sessionID, stopCrawl: opts?.stopCrawl ?? false })
    if (opts?.stopCrawl) {
      try {
        stopHackbrowser(sessionID)
      } catch {}
      Goal.pause(sessionID, "Interrupted by user")
    }
    const s = state()
    const match = s[sessionID]
    if (!match) {
      SessionStatus.set(sessionID, { type: "idle" })
      return
    }
    match.abort.abort()
    // Reject queued joiners before deleting state. Without this, callers that
    // joined via the loop's callbacks queue (parallel SessionPrompt.prompt for
    // the same sessionID) would hang forever — their resolution path runs
    // inside loop after `if (abort.aborted) break`, which reads
    // `state[sessionID]` after this function deletes it.
    // The IngestQueue chain hits this whenever an ingest task is awaiting a
    // running parent loop and Esc fires; the orphaned callbacks froze the
    // chain (see hackbrowser INTEGRATION.md §13.7).
    const error = new Error("session prompt cancelled")
    const callbacks = match.callbacks
    match.callbacks = []
    for (const cb of callbacks) cb.reject(error)
    delete s[sessionID]
    SessionStatus.set(sessionID, { type: "idle" })
    return
  }

  export const LoopInput = z.object({
    sessionID: Identifier.schema("session"),
    resume_existing: z.boolean().optional(),
  })
  export const loop = fn(LoopInput, async (input) => {
    const { sessionID, resume_existing } = input

    const abort = resume_existing ? resume(sessionID) : start(sessionID)
    if (!abort) {
      return new Promise<MessageV2.WithParts>((resolve, reject) => {
        const callbacks = state()[sessionID].callbacks
        callbacks.push({ resolve, reject })
      })
    }

    using _ = defer(() => cancel(sessionID))

    // Structured output state
    // Note: On session resumption, state is reset but outputFormat is preserved
    // on the user message and will be retrieved from lastUser below
    let structuredOutput: unknown | undefined

    let step = 0
    // Goal-mode bookkeeping: `continued` suppresses per-user-turn side effects
    // (title/summary) on synthetic continuation turns; `ranTurn` lets the
    // post-loop safety net distinguish "a turn ran" from an early no-op exit.
    let continued = false
    let ranTurn = false
    const session = await Session.get(sessionID)
    // Loop-termination Layer 2: one stuck-detector per subagent run (monologue rule).
    // Only observed for native subagents (gated below). `forceWrapUpNext` carries a
    // 1st-strike nudge from one step into the next (strip tools + wrap-up prompt).
    const stuckDetector = new StuckDetector({ ...DEFAULT_STUCK_CONFIG })
    let forceWrapUpNext = false
    // Loop-termination Layer 2b — CROSS-TURN identical-call guard. The within-turn
    // suppressor (resolveTools `sigCounts`) and the doom_loop check (processor) both
    // see only ONE generation, so a weak model that re-emits the SAME (tool,args)
    // once per turn across many turns evades both (observed: qwen re-emitting an
    // identical record_coverage_note ~26× → failure-to-terminate). Count each
    // signature over the whole subagent run; a byte-identical repeat past the limit
    // forces wrap-up (nudge) then aborts (backstop). Different args never collide
    // because toolSig includes the args, so legitimate probing is unaffected.
    const repeatDetector = new RepeatDetector(3)
    while (true) {
      SessionStatus.set(sessionID, { type: "busy" })
      log.info("loop", { step, sessionID })
      if (abort.aborted) break
      let msgs = await MessageV2.filterCompacted(MessageV2.stream(sessionID))

      let lastUser: MessageV2.User | undefined
      let lastAssistant: MessageV2.Assistant | undefined
      let lastFinished: MessageV2.Assistant | undefined
      let tasks: (MessageV2.CompactionPart | MessageV2.SubtaskPart)[] = []
      for (let i = msgs.length - 1; i >= 0; i--) {
        const msg = msgs[i]
        if (!lastUser && msg.info.role === "user") lastUser = msg.info as MessageV2.User
        if (!lastAssistant && msg.info.role === "assistant") lastAssistant = msg.info as MessageV2.Assistant
        if (!lastFinished && msg.info.role === "assistant" && msg.info.finish)
          lastFinished = msg.info as MessageV2.Assistant
        if (lastUser && lastFinished) break
        const task = msg.parts.filter((part) => part.type === "compaction" || part.type === "subtask")
        if (task && !lastFinished) {
          tasks.push(...task)
        }
      }

      if (!lastUser) throw new Error("No user message found in stream. This should never happen.")
      if (
        lastAssistant?.finish &&
        !["tool-calls", "unknown"].includes(lastAssistant.finish) &&
        lastUser.id < lastAssistant.id
      ) {
        if (lastAssistant.finish === "content-filter") {
          log.warn("exiting loop — content-filter", { sessionID, finish: lastAssistant.finish })
        } else {
          log.info("exiting loop", { sessionID })
        }
        break
      }

      step++
      if (step === 1 && !continued)
        ensureTitle({
          session,
          modelID: lastUser.model.modelID,
          providerID: lastUser.model.providerID,
          history: msgs,
        })

      let model = await Provider.getModel(lastUser.model.providerID, lastUser.model.modelID).catch((e) => {
        if (Provider.ModelNotFoundError.isInstance(e)) {
          const hint = e.data.suggestions?.length ? ` Did you mean: ${e.data.suggestions.join(", ")}?` : ""
          Bus.publish(Session.Event.Error, {
            sessionID,
            error: new NamedError.Unknown({
              message: `Model not found: ${e.data.providerID}/${e.data.modelID}.${hint}`,
            }).toObject(),
          })
        }
        throw e
      })
      // Phase 1.3: small-tier downgrade applied ONCE here, at run time, gated on the
      // running agent's useSmallModel — NOT persisted on the user message (which
      // keeps the original model so dispatched testers inherit the full tier). The
      // provider is kept; only the tier is forced down (anthropic→haiku, etc).
      const runAgent = lastUser.agent ? await Agent.get(lastUser.agent).catch(() => undefined) : undefined
      if (runAgent?.useSmallModel) {
        const small = await Provider.getSmallModel(model.providerID).catch(() => undefined)
        if (small) model = (await Provider.getModel(small.providerID, small.id).catch(() => undefined)) ?? model
      }
      const task = tasks.pop()

      // pending subtask
      // TODO: centralize "invoke tool" logic
      if (task?.type === "subtask") {
        const taskTool = await TaskTool.init()
        const taskModel = task.model ? await Provider.getModel(task.model.providerID, task.model.modelID) : model
        const assistantMessage = (await Session.updateMessage({
          id: Identifier.ascending("message"),
          role: "assistant",
          parentID: lastUser.id,
          sessionID,
          mode: task.agent,
          agent: task.agent,
          variant: lastUser.variant,
          path: {
            cwd: Instance.directory,
            root: Instance.worktree,
          },
          cost: 0,
          tokens: {
            input: 0,
            output: 0,
            reasoning: 0,
            cache: { read: 0, write: 0 },
          },
          modelID: taskModel.id,
          providerID: taskModel.providerID,
          time: {
            created: Date.now(),
          },
        })) as MessageV2.Assistant
        let part = (await Session.updatePart({
          id: Identifier.ascending("part"),
          messageID: assistantMessage.id,
          sessionID: assistantMessage.sessionID,
          type: "tool",
          callID: ulid(),
          tool: TaskTool.id,
          state: {
            status: "running",
            input: {
              prompt: task.prompt,
              description: task.description,
              subagent_type: task.agent,
              command: task.command,
            },
            time: {
              start: Date.now(),
            },
          },
        })) as MessageV2.ToolPart
        const taskArgs = {
          prompt: task.prompt,
          description: task.description,
          subagent_type: task.agent,
          command: task.command,
        }
        await Plugin.trigger(
          "tool.execute.before",
          {
            tool: "task",
            sessionID,
            callID: part.id,
          },
          { args: taskArgs },
        )
        let executionError: Error | undefined
        const taskAgent = await Agent.get(task.agent)
        const taskCtx: Tool.Context = {
          agent: task.agent,
          messageID: assistantMessage.id,
          sessionID: sessionID,
          abort,
          callID: part.callID,
          extra: { bypassAgentCheck: true },
          messages: msgs,
          async metadata(input) {
            await Session.updatePart({
              ...part,
              type: "tool",
              state: {
                ...part.state,
                ...input,
              },
            } satisfies MessageV2.ToolPart)
          },
          async ask(req) {
            await PermissionNext.ask({
              ...req,
              sessionID: sessionID,
              ruleset: PermissionNext.merge(taskAgent.permission, session.permission ?? []),
            })
          },
        }
        const result = await taskTool.execute(taskArgs, taskCtx).catch((error) => {
          executionError = error
          log.error("subtask execution failed", { error, agent: task.agent, description: task.description })
          return undefined
        })
        await Plugin.trigger(
          "tool.execute.after",
          {
            tool: "task",
            sessionID,
            callID: part.id,
            args: taskArgs,
          },
          result,
        )
        assistantMessage.finish = "tool-calls"
        assistantMessage.time.completed = Date.now()
        await Session.updateMessage(assistantMessage)
        if (result && part.state.status === "running") {
          const truncated = await Truncate.output(result.output ?? "", {})
          await Session.updatePart({
            ...part,
            state: {
              status: "completed",
              input: part.state.input,
              title: result.title,
              metadata: {
                ...result.metadata,
                truncated: truncated.truncated,
                ...("outputPath" in truncated && { outputPath: truncated.outputPath }),
              },
              output: truncated.content,
              attachments: result.attachments,
              time: {
                ...part.state.time,
                end: Date.now(),
              },
            },
          } satisfies MessageV2.ToolPart)
          // Record mission for agent performance tracking. Gate success on the
          // subagent's ACTUAL outcome (set by the task tool) — an aborted / errored
          // / step-capped run returns a result but did NOT complete, so it must not
          // count as success, and its (partial) output must not inflate findings.
          try {
            const outcome = (result.metadata as { outcome?: string } | undefined)?.outcome ?? "clean"
            const clean = outcome === "clean"
            const output = result.output ?? ""
            const findings = clean
              ? (
                  output.match(
                    /report_vulnerability|VULNERABILITY REPORTED|severity.{0,5}(?:critical|high|medium)/gi,
                  ) ?? []
                ).length
              : 0
            const vrtUpdates = clean
              ? (output.match(/update_vrt_check|tested_vulnerable|tested_not_vulnerable/gi) ?? []).length
              : 0
            AgentPerformance.recordMission(Session.root(sessionID), task.agent, {
              success: clean,
              findingsReported: findings,
              coverageContributed: vrtUpdates,
            })
          } catch {}
        }
        if (!result) {
          await Session.updatePart({
            ...part,
            state: {
              status: "error",
              error: executionError ? `Tool execution failed: ${executionError.message}` : "Tool execution failed",
              time: {
                start: part.state.status === "running" ? part.state.time.start : Date.now(),
                end: Date.now(),
              },
              metadata: part.metadata,
              input: part.state.input,
            },
          } satisfies MessageV2.ToolPart)
          // Record failed mission for agent performance tracking
          try {
            AgentPerformance.recordMission(Session.root(sessionID), task.agent, { success: false })
          } catch {}
        }

        if (task.command) {
          // Add synthetic user message to prevent certain reasoning models from erroring
          // If we create assistant messages w/ out user ones following mid loop thinking signatures
          // will be missing and it can cause errors for models like gemini for example
          const summaryUserMsg: MessageV2.User = {
            id: Identifier.ascending("message"),
            sessionID,
            role: "user",
            time: {
              created: Date.now(),
            },
            agent: lastUser.agent,
            model: lastUser.model,
          }
          await Session.updateMessage(summaryUserMsg)
          await Session.updatePart({
            id: Identifier.ascending("part"),
            messageID: summaryUserMsg.id,
            sessionID,
            type: "text",
            text: "Summarize the task tool output above and continue with your task.",
            synthetic: true,
          } satisfies MessageV2.TextPart)
        }

        continue
      }

      // pending compaction
      if (task?.type === "compaction") {
        const result = await SessionCompaction.process({
          messages: msgs,
          parentID: lastUser.id,
          abort,
          sessionID,
          auto: task.auto,
        })
        if (result === "stop") break
        continue
      }

      // context overflow, needs compaction
      if (
        lastFinished &&
        lastFinished.summary !== true &&
        (await SessionCompaction.isOverflow({ tokens: lastFinished.tokens, model }))
      ) {
        await SessionCompaction.create({
          sessionID,
          agent: lastUser.agent,
          model: lastUser.model,
          auto: true,
        })
        continue
      }

      // normal processing
      const agent = await Agent.get(lastUser.agent)
      if (step === 1 && agent.name.startsWith("cloud-analyst-")) {
        stuckDetector.configure({ enabled: true, maxMonologue: 8 })
      }
      const maxSteps = agent.steps ?? Infinity
      const isLastStep = step >= maxSteps
      // Hard backstop (loop-termination Layer 1): the forced wrap-up turn strips
      // tools (below) so the model finishes with text. If a provider STILL returned a
      // tool-call finish on that turn, we'd re-enter here with step > maxSteps — break
      // rather than loop forever. This is the only unconditional terminator.
      if (step > maxSteps) break
      // A wrap-up turn is forced either by the step-cap (Layer 1) or by the stuck-
      // detector's 1st-strike nudge (Layer 2). Consume the nudge flag here.
      const stuckWrapUp = forceWrapUpNext
      forceWrapUpNext = false
      const wrapUp = isLastStep || stuckWrapUp
      msgs = await insertReminders({
        messages: msgs,
        agent,
        session,
      })

      const processor = SessionProcessor.create({
        assistantMessage: (await Session.updateMessage({
          id: Identifier.ascending("message"),
          parentID: lastUser.id,
          role: "assistant",
          mode: agent.name,
          agent: agent.name,
          variant: lastUser.variant,
          // Mark the forced wrap-up turn so callers (task tool) can tell a
          // step-capped / stuck run apart from a genuinely clean finish.
          ...(isLastStep ? { stepCapped: true } : {}),
          ...(stuckWrapUp ? { stuckNudged: true } : {}),
          path: {
            cwd: Instance.directory,
            root: Instance.worktree,
          },
          cost: 0,
          tokens: {
            input: 0,
            output: 0,
            reasoning: 0,
            cache: { read: 0, write: 0 },
          },
          modelID: model.id,
          providerID: model.providerID,
          time: {
            created: Date.now(),
          },
          sessionID,
        })) as MessageV2.Assistant,
        sessionID: sessionID,
        model,
        abort,
      })
      using _ = defer(() => InstructionPrompt.clear(processor.message.id))

      // Check if user explicitly invoked an agent via @ in this turn
      const lastUserMsg = msgs.findLast((m) => m.info.role === "user")
      const bypassAgentCheck = lastUserMsg?.parts.some((p) => p.type === "agent") ?? false

      const tools = await resolveTools({
        agent,
        session,
        model,
        tools: lastUser.tools,
        processor,
        bypassAgentCheck,
        messages: msgs,
      })

      // Inject StructuredOutput tool if JSON schema mode enabled
      if (lastUser.format?.type === "json_schema") {
        tools["StructuredOutput"] = createStructuredOutputTool({
          schema: lastUser.format.schema,
          onSuccess(output) {
            structuredOutput = output
          },
        })
      }

      // Loop-termination enforcement (Layer 1): on the capped/last turn, remove every
      // tool so the model MUST emit a plain-text final message → finish becomes "stop"
      // → the modelFinished exit (below) fires. Without this the model can keep calling
      // tools forever — max-steps.txt claims tools are disabled but nothing disabled
      // them. In json_schema mode keep only StructuredOutput (that mode's designated
      // exit). Combined with the `step > maxSteps` break above, termination is absolute.
      // `wrapUp` covers both the step-cap (Layer 1) and a stuck-detector nudge (Layer 2).
      if (wrapUp) {
        const structured = lastUser.format?.type === "json_schema" ? tools["StructuredOutput"] : undefined
        for (const key of Object.keys(tools)) delete tools[key]
        if (structured) tools["StructuredOutput"] = structured
      }

      if (step === 1 && !continued) {
        SessionSummary.summarize({
          sessionID: sessionID,
          messageID: lastUser.id,
        })
      }

      const sessionMessages = structuredClone(msgs)

      // Ephemerally wrap queued user messages with a reminder to stay on track
      if (step > 1 && lastFinished) {
        for (const msg of sessionMessages) {
          if (msg.info.role !== "user" || msg.info.id <= lastFinished.id) continue
          for (const part of msg.parts) {
            if (part.type !== "text" || part.ignored || part.synthetic) continue
            if (!part.text.trim()) continue
            part.text = [
              "<system-reminder>",
              "The user sent the following message:",
              part.text,
              "",
              "Please address this message and continue with your tasks.",
              "</system-reminder>",
            ].join("\n")
          }
        }
      }

      await Plugin.trigger("experimental.chat.messages.transform", {}, { messages: sessionMessages })

      // Build system prompt, adding structured output instruction if needed
      const system = [...(await SystemPrompt.environment(model)), ...(await InstructionPrompt.system())]
      const format = lastUser.format ?? { type: "text" }
      if (format.type === "json_schema") {
        system.push(STRUCTURED_OUTPUT_SYSTEM_PROMPT)
      }

      // Inject methodology context if the session has intel data. Scope it to the
      // running agent's lane when it's a wstg-tester (Phase 2.3) — orchestrator
      // (non-tester) gets the full routing view. Cloud agents get cloud-specific
      // intel context instead of web-proxy methodology.
      const isCloudAgent = lastUser.agent?.startsWith("cloud-") ?? false
      const methodologyCtx = MethodologyContext.generate(Session.root(sessionID), testerClass(lastUser.agent), { cloud: isCloudAgent })
      if (methodologyCtx) system.push(methodologyCtx)

      // Inject MCP tool availability info so the LLM knows to use tool_search
      const mcpLazyStats = LazyToolRegistry.stats()
      if (mcpLazyStats.available > 0) {
        const allLazy = LazyToolRegistry.getAll()
        const byServer = new Map<string, string[]>()
        for (const t of allLazy) {
          const server = t.mcpServer ?? "unknown"
          if (!byServer.has(server)) byServer.set(server, [])
          byServer.get(server)!.push(t.name)
        }
        const lines = [
          "# MCP Tools",
          `You have ${mcpLazyStats.available} tools available from MCP servers. These tools are NOT yet in your context.`,
          "Use `tool_search` to find tools by capability, then `load_tools` to make them usable.",
          "",
          "Available servers:",
        ]
        for (const [server, toolNames] of byServer) {
          const preview = toolNames.slice(0, 5).join(", ")
          const suffix = toolNames.length > 5 ? `, ... (+${toolNames.length - 5} more)` : ""
          lines.push(`- **${server}**: ${toolNames.length} tools — ${preview}${suffix}`)
        }
        if (mcpLazyStats.loaded > 0) {
          lines.push(
            "",
            `Currently loaded: ${mcpLazyStats.loaded} tool(s) (${mcpLazyStats.estimatedTokens} tokens used)`,
          )
        }
        system.push(lines.join("\n"))
      }

      // Inject disabled MCP server awareness so the agent can remind the
      // user to enable them when relevant capabilities are needed.
      const mcpStatus = await MCP.status()
      const disabledServers = Object.entries(mcpStatus)
        .filter(([, s]) => s.status === "disabled")
        .map(([name]) => name)
      if (disabledServers.length > 0) {
        system.push(
          [
            "# Disabled MCP Servers",
            `The following ${disabledServers.length} MCP servers are installed but disabled: ${disabledServers.join(", ")}.`,
            "If the user asks about capabilities these servers provide, inform them that the relevant MCP server is available but disabled, and they can enable it via the MCP panel or `cyberstrike mcp enable <name>`.",
          ].join("\n"),
        )
      }

      // Inject skill awareness so the agent knows to use the skill tool
      const allSkills = await Skill.all()
      if (allSkills.length > 0) {
        const byCategory = new Map<string, number>()
        for (const s of allSkills) {
          const cat = s.category ?? "other"
          byCategory.set(cat, (byCategory.get(cat) ?? 0) + 1)
        }
        const lines = [
          "# Skills",
          `You have ${allSkills.length} specialized security testing skills available. Use the \`skill\` tool to search, load, and manage them.`,
          "Skills provide detailed testing procedures, payloads, and checklists. Load relevant skills before starting a test.",
          "",
          "Available categories:",
        ]
        for (const [cat, count] of [...byCategory].sort((a, b) => b[1] - a[1])) {
          lines.push(`- **${cat}**: ${count} skills`)
        }
        if (agent.skills?.length) {
          lines.push("", "Recommended skills for this agent (load these first):")
          for (const name of agent.skills) lines.push(`- ${name}`)
        }
        const loaded = SkillContext.active()
        if (loaded.length > 0) {
          lines.push("", `Currently loaded: ${loaded.join(", ")} (${SkillContext.tokenCount()} tokens)`)
        }
        system.push(lines.join("\n"))
      }

      // Pre-flight token check — trigger compaction before wasting an API call
      const modelMessages = await MessageV2.toModelMessages(
        lastUser.excludeHistory
          ? MessageV2.filterToOnly(sessionMessages, lastUser.id)
          : MessageV2.filterExcluded(sessionMessages, lastUser.id),
        model,
      )
      const preflightEstimate = Token.estimate(safeStringify(modelMessages) + system.join(""))
      const preflightLimit = model.limit.input
        ? model.limit.input
        : model.limit.context - ProviderTransform.maxOutputTokens(model)
      if (preflightLimit > 0 && preflightEstimate >= preflightLimit * 0.95) {
        log.info("pre-flight overflow detected, triggering compaction", {
          estimated: preflightEstimate,
          limit: preflightLimit,
          utilization: Math.round((preflightEstimate / preflightLimit) * 100),
        })
        await SessionCompaction.create({
          sessionID,
          agent: lastUser.agent,
          model: lastUser.model,
          auto: true,
        })
        continue
      }

      ranTurn = true
      const result = await processor.process({
        user: lastUser,
        agent,
        abort,
        sessionID,
        system,
        messages: [
          ...modelMessages,
          ...(wrapUp
            ? [
                {
                  role: "assistant" as const,
                  content: stuckWrapUp ? STUCK_WRAP_UP : MAX_STEPS,
                },
              ]
            : []),
        ],
        tools,
        model,
        toolChoice: format.type === "json_schema" ? "required" : undefined,
      })

      // Context usage logging
      const tokens = processor.message.tokens
      const totalTokens = tokens.input + tokens.output + tokens.cache.read + tokens.cache.write
      const contextLimit = model.limit.input
        ? model.limit.input
        : model.limit.context - ProviderTransform.maxOutputTokens(model)
      log.info("context usage", {
        input: tokens.input,
        output: tokens.output,
        cacheRead: tokens.cache.read,
        cacheWrite: tokens.cache.write,
        total: totalTokens,
        contextLimit,
        utilization: contextLimit > 0 ? Math.round((totalTokens / contextLimit) * 100) : 0,
      })

      // Some providers (e.g. DeepSeek via @ai-sdk/openai-compatible) omit finishReason
      // in the finish-step event. Without a finish reason the early-exit check at the
      // top of the loop never fires and the model re-enters indefinitely. But if the
      // model emitted tool calls, the loop MUST continue so results are fed back — a
      // blind "stop" default kills inspection sub-sessions after one turn (#51).
      if (!processor.message.finish) {
        const stepParts = await MessageV2.parts(processor.message.id)
        const hasToolCalls = stepParts.some((p) => p.type === "tool")
        processor.message.finish = hasToolCalls ? "tool-calls" : "stop"
      }

      // If structured output was captured, save it and exit immediately
      // This takes priority because the StructuredOutput tool was called successfully
      if (structuredOutput !== undefined) {
        processor.message.structured = structuredOutput
        await Session.updateMessage(processor.message)
        break
      }

      // Check if model finished (finish reason is not "tool-calls" or "unknown")
      const modelFinished = processor.message.finish && !["tool-calls", "unknown"].includes(processor.message.finish)

      if (modelFinished && !processor.message.error) {
        if (processor.message.finish === "content-filter") {
          processor.message.error = new NamedError.Unknown({
            message:
              "The provider's content filter blocked this response. The session has been paused — send a new message to continue.",
          }).toObject()
          log.warn("content-filter finish reason — surfacing as error", { sessionID })
          await Session.updateMessage(processor.message)
          break
        }
        if (format.type === "json_schema") {
          // Model stopped without calling StructuredOutput tool
          processor.message.error = new MessageV2.StructuredOutputError({
            message: "Model did not produce structured output",
            retries: 0,
          }).toObject()
          await Session.updateMessage(processor.message)
          break
        }
        await Session.updateMessage(processor.message)
        const outcome = await goalAfterTurn({
          session,
          sessionID,
          user: lastUser,
          message: processor.message,
          abort,
        })
        if (outcome === "continue") {
          step = 0
          continued = true
          continue
        }
        break
      }

      // Loop-termination Layer 2: feed the stuck-detector this step's tool calls, but
      // ONLY when the model is CONTINUING (made tool calls). A natural text finish exits
      // cleanly below and must NOT be reclassified as stuck. Native subagents only.
      if (!modelFinished && agent.mode === "subagent" && agent.native === true) {
        const stepParts = await MessageV2.parts(processor.message.id)
        const toolCalls = stepParts
          .filter((p) => p.type === "tool")
          .map((p) => ({ tool: p.tool, input: p.state.status !== "pending" ? p.state.input : undefined }))
        // Monologue rule (Layer 2) — DISABLED by default (over-fires; see stuck-detector.ts).
        // Left wired so it can be re-enabled with a properly scoped config later.
        const verdict = stuckDetector.observe({ toolCalls })
        if (verdict.kind === "nudge") {
          forceWrapUpNext = true
          log.warn("stuck-detector nudge — forcing wrap-up next turn", {
            reason: verdict.reason,
            detail: verdict.detail,
            sessionID,
          })
        } else if (verdict.kind === "abort") {
          processor.message.stuckAborted = true
          await Session.updateMessage(processor.message)
          log.warn("stuck-detector abort — terminating subagent", {
            reason: verdict.reason,
            detail: verdict.detail,
            sessionID,
          })
          break
        }

        // Layer 2b: cross-turn identical-call loop (the doom_loop's cross-turn twin).
        // Byte-identical (tool,args) re-emitted past the limit across turns = a
        // failure-to-terminate loop. Nudge first (forces a tool-free wrap-up next
        // turn), abort as backstop if it somehow keeps repeating.
        // Exempt READ_ONLY_TOOLS only: re-polling status/context with identical args
        // (e.g. the orchestrator re-reading web_get_session_context({}) each ingest)
        // is normal, not a loop — counting it would kill legitimate pipeline drivers.
        // Status-writes (record_coverage_note/update_vrt_check) are NOT read-only and
        // DO count here — a byte-identical re-write is exactly the loop we target.
        const repeatSigs = toolCalls
          .filter((c) => c.input !== undefined && !READ_ONLY_TOOLS.has(c.tool))
          .map((c) => toolSig(c.tool, c.input))
        const repeatVerdict = repeatDetector.observe(repeatSigs)
        if (repeatVerdict === "nudge") {
          forceWrapUpNext = true
          log.warn("cross-turn repeat nudge — forcing wrap-up next turn", { sessionID })
        } else if (repeatVerdict === "abort" && !processor.message.stuckAborted) {
          processor.message.stuckAborted = true
          await Session.updateMessage(processor.message)
          log.warn("cross-turn repeat abort — terminating subagent", { sessionID })
          break
        }
      }

      if (result === "stop") break
      if (result === "compact") {
        await SessionCompaction.create({
          sessionID,
          agent: lastUser.agent,
          model: lastUser.model,
          auto: true,
        })
      }
      continue
    }
    await goalPauseIfActive({ session, sessionID, abort, ranTurn })
    SessionCompaction.prune({ sessionID })
    for await (const item of MessageV2.stream(sessionID)) {
      if (item.info.role === "user") continue
      const queued = state()[sessionID]?.callbacks ?? []
      for (const q of queued) {
        q.resolve(item)
      }
      return item
    }
    throw new Error("Impossible")
  })

  export async function lastModel(sessionID: string) {
    for await (const item of MessageV2.stream(sessionID)) {
      if (item.info.role === "user" && item.info.model) return item.info.model
    }
    return Provider.defaultModel()
  }

  // Model for an active hackbrowser/web crawl, set at launch from the UI's selected model. A crawl is
  // kicked off out-of-band (the launch dialog / slash / CLI — NOT a chat message), so lastModel() has
  // no user turn to read and falls through to Provider.defaultModel() = the provider's catalog default
  // (e.g. the expensive deepseek-v4-pro), ignoring whatever model the user actually selected. Launch
  // records the pick here so the navigator and the driver banner plan with it.
  const runModel = new Map<string, { providerID: string; modelID: string }>()
  export function setRunModel(sessionID: string, model?: { providerID: string; modelID: string }) {
    if (model) return void runModel.set(sessionID, model)
    runModel.delete(sessionID)
  }
  export async function webModel(sessionID: string) {
    const run = runModel.get(sessionID)
    if (run) return run
    return lastModel(sessionID)
  }

  // The agent of the most recent user turn — so a programmatic re-prompt (idle watchdog) continues under
  // the SAME agent the session was driven with, not a default. Undefined when the session has no agent.
  export async function lastAgent(sessionID: string): Promise<string | undefined> {
    for await (const item of MessageV2.stream(sessionID)) {
      if (item.info.role === "user" && item.info.agent) return item.info.agent
    }
    return undefined
  }

  /** @internal Exported for testing */
  export async function resolveTools(input: {
    agent: Agent.Info
    model: Provider.Model
    session: Session.Info
    tools?: Record<string, boolean>
    processor: SessionProcessor.Info
    bypassAgentCheck: boolean
    messages: MessageV2.WithParts[]
  }) {
    using _ = log.time("resolveTools")
    const tools: Record<string, AITool> = {}

    // Within-turn duplicate suppression (loop-termination). A weak model can emit the
    // SAME (tool+args) call dozens/hundreds of times in ONE generation. This resolveTools
    // call maps 1:1 to one assistant message (one step), so a Map here counts signatures
    // per step. Past a small threshold, execute() short-circuits with a feedback result
    // instead of running the duplicate. Gated to native subagents (the proxy pipeline) so
    // interactive/primary agents are untouched. Same keying as the doom_loop check.
    const suppressDuplicates = input.agent.mode === "subagent" && input.agent.native === true
    const DUP_SUPPRESS_THRESHOLD = 3
    const sigCounts = new Map<string, number>()

    const context = (args: any, options: ToolCallOptions): Tool.Context => ({
      sessionID: input.session.id,
      abort: options.abortSignal!,
      messageID: input.processor.message.id,
      callID: options.toolCallId,
      extra: { model: input.model, bypassAgentCheck: input.bypassAgentCheck },
      agent: input.agent.name,
      messages: input.messages,
      metadata: async (val: { title?: string; metadata?: any }) => {
        const match = input.processor.partFromToolCall(options.toolCallId)
        if (match && match.state.status === "running") {
          await Session.updatePart({
            ...match,
            state: {
              title: val.title,
              metadata: val.metadata,
              status: "running",
              input: args,
              time: {
                start: Date.now(),
              },
            },
          })
        }
      },
      async ask(req) {
        await PermissionNext.ask({
          ...req,
          sessionID: input.session.id,
          tool: { messageID: input.processor.message.id, callID: options.toolCallId },
          ruleset: PermissionNext.merge(input.agent.permission, input.session.permission ?? []),
        })
      },
    })

    for (const item of await ToolRegistry.tools(
      { modelID: input.model.api.id, providerID: input.model.providerID },
      input.agent,
    )) {
      // A tool's parameter schema must be a valid zod (v4) schema so it can be
      // rendered to JSON Schema for the model. A plugin/domain tool built against a
      // mismatched zod copy (version skew) has no `._zod` and would throw here —
      // that must not take down the whole agent's prompt, so skip the offending
      // tool with a clear log rather than crashing. Its domain still loads.
      let schema: unknown
      try {
        schema = ProviderTransform.schema(input.model, z.toJSONSchema(item.parameters))
      } catch (err) {
        log.error("skipping tool with an unrenderable parameter schema", {
          tool: item.id,
          error: err instanceof Error ? err.message : String(err),
        })
        continue
      }
      tools[item.id] = tool({
        id: item.id as any,
        description: item.description,
        inputSchema: jsonSchema(schema as any),
        async execute(args, options) {
          const ctx = context(args, options)
          if (suppressDuplicates) {
            const sig = toolSig(item.id, args)
            const n = (sigCounts.get(sig) ?? 0) + 1
            sigCounts.set(sig, n)
            if (n > DUP_SUPPRESS_THRESHOLD) {
              log.warn("duplicate tool call suppressed", { tool: item.id, count: n, sessionID: ctx.sessionID })
              return {
                title: "duplicate suppressed",
                output:
                  `This exact ${item.id} call (identical arguments) was already made ${n - 1}× this turn and ` +
                  `returns the same result every time. It was SKIPPED. Stop repeating identical calls — change ` +
                  `the arguments if you have more to test, or finish with a plain-text summary.`,
                metadata: {},
              }
            }
          }
          await Plugin.trigger(
            "tool.execute.before",
            {
              tool: item.id,
              sessionID: ctx.sessionID,
              callID: ctx.callID,
            },
            {
              args,
            },
          )
          const result = await item.execute(args, ctx)
          await Plugin.trigger(
            "tool.execute.after",
            {
              tool: item.id,
              sessionID: ctx.sessionID,
              callID: ctx.callID,
              args,
            },
            result,
          )
          return result
        },
      })
    }

    // Initialize lazy tool registry for MCP tools
    await ToolRegistry.initLazyRegistry()
    const lazyStats = LazyToolRegistry.stats()

    // If lazy registry has tools, only include loaded ones (+ eager fallback)
    const mcpToolSource: Record<string, AITool> =
      lazyStats.available > 0 ? ToolRegistry.getLoadedMCPTools() : await MCP.tools()

    for (const [key, item] of Object.entries(mcpToolSource)) {
      const execute = item.execute
      if (!execute) continue

      const transformed = ProviderTransform.schema(input.model, asSchema(item.inputSchema).jsonSchema as JSONSchema7)
      item.inputSchema = jsonSchema(transformed)
      // Wrap execute to add plugin hooks and format output
      item.execute = async (args: any, opts: any) => {
        const ctx = context(args, opts)

        await Plugin.trigger(
          "tool.execute.before",
          {
            tool: key,
            sessionID: ctx.sessionID,
            callID: opts.toolCallId,
          },
          {
            args,
          },
        )

        await ctx.ask({
          permission: key,
          metadata: {},
          patterns: ["*"],
          always: ["*"],
        })

        const result = await execute(args, opts)

        await Plugin.trigger(
          "tool.execute.after",
          {
            tool: key,
            sessionID: ctx.sessionID,
            callID: opts.toolCallId,
            args,
          },
          result,
        )

        const textParts: string[] = []
        const attachments: MessageV2.FilePart[] = []

        for (const contentItem of result.content) {
          if (contentItem.type === "text") {
            textParts.push(contentItem.text)
          } else if (contentItem.type === "image") {
            attachments.push({
              id: Identifier.ascending("part"),
              sessionID: input.session.id,
              messageID: input.processor.message.id,
              type: "file",
              mime: contentItem.mimeType,
              url: `data:${contentItem.mimeType};base64,${contentItem.data}`,
            })
          } else if (contentItem.type === "resource") {
            const { resource } = contentItem
            if (resource.text) {
              textParts.push(resource.text)
            }
            if (resource.blob) {
              attachments.push({
                id: Identifier.ascending("part"),
                sessionID: input.session.id,
                messageID: input.processor.message.id,
                type: "file",
                mime: resource.mimeType ?? "application/octet-stream",
                url: `data:${resource.mimeType ?? "application/octet-stream"};base64,${resource.blob}`,
                filename: resource.uri,
              })
            }
          }
        }

        const truncated = await Truncate.output(textParts.join("\n\n"), {}, input.agent)
        const metadata = {
          ...(result.metadata ?? {}),
          truncated: truncated.truncated,
          ...(truncated.truncated && { outputPath: truncated.outputPath }),
        }

        return {
          title: "",
          metadata,
          output: truncated.content,
          attachments,
          content: truncated.truncated ? undefined : result.content, // skip raw content when truncated to avoid double inclusion
        }
      }
      tools[key] = item
    }

    return tools
  }

  /** @internal Exported for testing */
  export function createStructuredOutputTool(input: {
    schema: Record<string, any>
    onSuccess: (output: unknown) => void
  }): AITool {
    // Remove $schema property if present (not needed for tool input)
    const { $schema, ...toolSchema } = input.schema

    return tool({
      id: "StructuredOutput" as any,
      description: STRUCTURED_OUTPUT_DESCRIPTION,
      inputSchema: jsonSchema(toolSchema as any),
      async execute(args) {
        // AI SDK validates args against inputSchema before calling execute()
        input.onSuccess(args)
        return {
          output: "Structured output captured successfully.",
          title: "Structured Output",
          metadata: { valid: true },
        }
      },
      toModelOutput(result) {
        return {
          type: "text",
          value: result.output,
        }
      },
    })
  }

  async function createUserMessage(input: PromptInput) {
    const agent = await Agent.get(input.agent ?? (await Agent.defaultAgent()))

    // Store the ORIGINAL (requested) model on the user message — do NOT apply the
    // useSmallModel tier downgrade here. Persisting the downgrade poisons model
    // inheritance: dispatched testers (no useSmallModel) would inherit the
    // orchestrator's downgraded tier. The downgrade is a run-time concern applied
    // once at assistant model resolution (see the loop in `prompt`), gated on the
    // running agent's useSmallModel — keeping user messages at the original model.
    const model = input.model ?? agent.model ?? (await lastModel(input.sessionID))
    const full =
      !input.variant && agent.variant
        ? await Provider.getModel(model.providerID, model.modelID).catch(() => undefined)
        : undefined
    const variant = input.variant ?? (agent.variant && full?.variants?.[agent.variant] ? agent.variant : undefined)

    const info: MessageV2.Info = {
      id: input.messageID ?? Identifier.ascending("message"),
      role: "user",
      sessionID: input.sessionID,
      time: {
        created: Date.now(),
      },
      tools: input.tools,
      agent: agent.name,
      model,
      system: input.system,
      format: input.format,
      variant,
      excludeHistory: input.excludeHistory,
    }
    using _ = defer(() => InstructionPrompt.clear(info.id))

    const parts = await Promise.all(
      input.parts.map(async (part): Promise<MessageV2.Part[]> => {
        if (part.type === "file") {
          // before checking the protocol we check if this is an mcp resource because it needs special handling
          if (part.source?.type === "resource") {
            const { clientName, uri } = part.source
            log.info("mcp resource", { clientName, uri, mime: part.mime })

            const pieces: MessageV2.Part[] = [
              {
                id: Identifier.ascending("part"),
                messageID: info.id,
                sessionID: input.sessionID,
                type: "text",
                synthetic: true,
                text: `Reading MCP resource: ${part.filename} (${uri})`,
              },
            ]

            try {
              const resourceContent = await MCP.readResource(clientName, uri)
              if (!resourceContent) {
                throw new Error(`Resource not found: ${clientName}/${uri}`)
              }

              // Handle different content types
              const contents = Array.isArray(resourceContent.contents)
                ? resourceContent.contents
                : [resourceContent.contents]

              for (const content of contents) {
                if ("text" in content && content.text) {
                  pieces.push({
                    id: Identifier.ascending("part"),
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: content.text as string,
                  })
                } else if ("blob" in content && content.blob) {
                  // Handle binary content if needed
                  const mimeType = "mimeType" in content ? content.mimeType : part.mime
                  pieces.push({
                    id: Identifier.ascending("part"),
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: `[Binary content: ${mimeType}]`,
                  })
                }
              }

              pieces.push({
                ...part,
                id: part.id ?? Identifier.ascending("part"),
                messageID: info.id,
                sessionID: input.sessionID,
              })
            } catch (error: unknown) {
              log.error("failed to read MCP resource", { error, clientName, uri })
              const message = error instanceof Error ? error.message : String(error)
              pieces.push({
                id: Identifier.ascending("part"),
                messageID: info.id,
                sessionID: input.sessionID,
                type: "text",
                synthetic: true,
                text: `Failed to read MCP resource ${part.filename}: ${message}`,
              })
            }

            return pieces
          }
          const url = new URL(part.url)
          switch (url.protocol) {
            case "data:":
              if (part.mime === "text/plain") {
                return [
                  {
                    id: Identifier.ascending("part"),
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: `Called the Read tool with the following input: ${JSON.stringify({ filePath: part.filename })}`,
                  },
                  {
                    id: Identifier.ascending("part"),
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: Buffer.from(part.url, "base64url").toString(),
                  },
                  {
                    ...part,
                    id: part.id ?? Identifier.ascending("part"),
                    messageID: info.id,
                    sessionID: input.sessionID,
                  },
                ]
              }
              break
            case "file:":
              log.info("file", { mime: part.mime })
              // have to normalize, symbol search returns absolute paths
              // Decode the pathname since URL constructor doesn't automatically decode it
              const filepath = fileURLToPath(part.url)
              const stat = await Bun.file(filepath)
                .stat()
                .catch(() => undefined)

              if (stat?.isDirectory()) {
                part.mime = "application/x-directory"
              }

              if (part.mime === "text/plain") {
                let offset: number | undefined = undefined
                let limit: number | undefined = undefined
                const range = {
                  start: url.searchParams.get("start"),
                  end: url.searchParams.get("end"),
                }
                if (range.start != null) {
                  const filePathURI = part.url.split("?")[0]
                  let start = parseInt(range.start)
                  let end = range.end ? parseInt(range.end) : undefined
                  // some LSP servers (eg, gopls) don't give full range in
                  // workspace/symbol searches, so we'll try to find the
                  // symbol in the document to get the full range
                  if (start === end) {
                    const symbols = await LSP.documentSymbol(filePathURI).catch(() => [])
                    for (const symbol of symbols) {
                      let range: LSP.Range | undefined
                      if ("range" in symbol) {
                        range = symbol.range
                      } else if ("location" in symbol) {
                        range = symbol.location.range
                      }
                      if (range?.start?.line && range?.start?.line === start) {
                        start = range.start.line
                        end = range?.end?.line ?? start
                        break
                      }
                    }
                  }
                  offset = Math.max(start, 1)
                  if (end) {
                    limit = end - (offset - 1)
                  }
                }
                const args = { filePath: filepath, offset, limit }

                const pieces: MessageV2.Part[] = [
                  {
                    id: Identifier.ascending("part"),
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: `Called the Read tool with the following input: ${JSON.stringify(args)}`,
                  },
                ]

                await ReadTool.init()
                  .then(async (t) => {
                    const model = await Provider.getModel(info.model.providerID, info.model.modelID)
                    const readCtx: Tool.Context = {
                      sessionID: input.sessionID,
                      abort: new AbortController().signal,
                      agent: input.agent!,
                      messageID: info.id,
                      extra: { bypassCwdCheck: true, model },
                      messages: [],
                      metadata: async () => {},
                      ask: async () => {},
                    }
                    const result = await t.execute(args, readCtx)
                    pieces.push({
                      id: Identifier.ascending("part"),
                      messageID: info.id,
                      sessionID: input.sessionID,
                      type: "text",
                      synthetic: true,
                      text: result.output,
                    })
                    if (result.attachments?.length) {
                      pieces.push(
                        ...result.attachments.map((attachment) => ({
                          ...attachment,
                          synthetic: true,
                          filename: attachment.filename ?? part.filename,
                          messageID: info.id,
                          sessionID: input.sessionID,
                        })),
                      )
                    } else {
                      pieces.push({
                        ...part,
                        id: part.id ?? Identifier.ascending("part"),
                        messageID: info.id,
                        sessionID: input.sessionID,
                      })
                    }
                  })
                  .catch((error) => {
                    log.error("failed to read file", { error })
                    const message = error instanceof Error ? error.message : error.toString()
                    Bus.publish(Session.Event.Error, {
                      sessionID: input.sessionID,
                      error: new NamedError.Unknown({
                        message,
                      }).toObject(),
                    })
                    pieces.push({
                      id: Identifier.ascending("part"),
                      messageID: info.id,
                      sessionID: input.sessionID,
                      type: "text",
                      synthetic: true,
                      text: `Read tool failed to read ${filepath} with the following error: ${message}`,
                    })
                  })

                return pieces
              }

              if (part.mime === "application/x-directory") {
                const args = { filePath: filepath }
                const listCtx: Tool.Context = {
                  sessionID: input.sessionID,
                  abort: new AbortController().signal,
                  agent: input.agent!,
                  messageID: info.id,
                  extra: { bypassCwdCheck: true },
                  messages: [],
                  metadata: async () => {},
                  ask: async () => {},
                }
                const result = await ReadTool.init().then((t) => t.execute(args, listCtx))
                return [
                  {
                    id: Identifier.ascending("part"),
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: `Called the Read tool with the following input: ${JSON.stringify(args)}`,
                  },
                  {
                    id: Identifier.ascending("part"),
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: result.output,
                  },
                  {
                    ...part,
                    id: part.id ?? Identifier.ascending("part"),
                    messageID: info.id,
                    sessionID: input.sessionID,
                  },
                ]
              }

              const file = Bun.file(filepath)
              FileTime.read(input.sessionID, filepath)
              return [
                {
                  id: Identifier.ascending("part"),
                  messageID: info.id,
                  sessionID: input.sessionID,
                  type: "text",
                  text: `Called the Read tool with the following input: {\"filePath\":\"${filepath}\"}`,
                  synthetic: true,
                },
                {
                  id: part.id ?? Identifier.ascending("part"),
                  messageID: info.id,
                  sessionID: input.sessionID,
                  type: "file",
                  url: `data:${part.mime};base64,` + Buffer.from(await file.bytes()).toString("base64"),
                  mime: part.mime,
                  filename: part.filename!,
                  source: part.source,
                },
              ]
          }
        }

        if (part.type === "agent") {
          // Check if this agent would be denied by task permission
          const perm = PermissionNext.evaluate("task", part.name, agent.permission)
          const hint = perm.action === "deny" ? " . Invoked by user; guaranteed to exist." : ""
          return [
            {
              id: Identifier.ascending("part"),
              ...part,
              messageID: info.id,
              sessionID: input.sessionID,
            },
            {
              id: Identifier.ascending("part"),
              messageID: info.id,
              sessionID: input.sessionID,
              type: "text",
              synthetic: true,
              // An extra space is added here. Otherwise the 'Use' gets appended
              // to user's last word; making a combined word
              text:
                " Use the above message and context to generate a prompt and call the task tool with subagent: " +
                part.name +
                hint,
            },
          ]
        }

        return [
          {
            id: Identifier.ascending("part"),
            ...part,
            messageID: info.id,
            sessionID: input.sessionID,
          },
        ]
      }),
    ).then((x) => x.flat())

    await Plugin.trigger(
      "chat.message",
      {
        sessionID: input.sessionID,
        agent: input.agent,
        model: input.model,
        messageID: input.messageID,
        variant: input.variant,
      },
      {
        message: info,
        parts,
      },
    )

    await Session.updateMessage(info)
    for (const part of parts) {
      await Session.updatePart(part)
    }

    return {
      info,
      parts,
    }
  }

  async function insertReminders(input: { messages: MessageV2.WithParts[]; agent: Agent.Info; session: Session.Info }) {
    const userMessage = input.messages.findLast((msg) => msg.info.role === "user")
    if (!userMessage) return input.messages

    // Plan mode disabled — no plan/build agent switching
    if (!Flag.CYBERSTRIKE_EXPERIMENTAL_PLAN_MODE) {
      return input.messages
    }

    // New plan mode logic when flag is enabled
    const assistantMessage = input.messages.findLast((msg) => msg.info.role === "assistant")

    // Switching from plan mode to build mode
    if (input.agent.name !== "plan" && assistantMessage?.info.agent === "plan") {
      const plan = Session.plan(input.session)
      const exists = await Bun.file(plan).exists()
      if (exists) {
        const part = await Session.updatePart({
          id: Identifier.ascending("part"),
          messageID: userMessage.info.id,
          sessionID: userMessage.info.sessionID,
          type: "text",
          text:
            BUILD_SWITCH + "\n\n" + `A plan file exists at ${plan}. You should execute on the plan defined within it`,
          synthetic: true,
        })
        userMessage.parts.push(part)
      }
      return input.messages
    }

    // Entering plan mode
    if (input.agent.name === "plan" && assistantMessage?.info.agent !== "plan") {
      const plan = Session.plan(input.session)
      const exists = await Bun.file(plan).exists()
      if (!exists) await fs.mkdir(path.dirname(plan), { recursive: true })
      const part = await Session.updatePart({
        id: Identifier.ascending("part"),
        messageID: userMessage.info.id,
        sessionID: userMessage.info.sessionID,
        type: "text",
        text: `<system-reminder>
Plan mode is active. The user indicated that they do not want you to execute yet -- you MUST NOT make any edits (with the exception of the plan file mentioned below), run any non-readonly tools (including changing configs or making commits), or otherwise make any changes to the system. This supersedes any other instructions you have received.

## Plan File Info:
${exists ? `A plan file already exists at ${plan}. You can read it and make incremental edits using the edit tool.` : `No plan file exists yet. You should create your plan at ${plan} using the write tool.`}
You should build your plan incrementally by writing to or editing this file. NOTE that this is the only file you are allowed to edit - other than this you are only allowed to take READ-ONLY actions.

## Plan Workflow

### Phase 1: Initial Understanding
Goal: Gain a comprehensive understanding of the user's request by reading through code and asking them questions. Critical: In this phase you should only use the explore subagent type.

1. Focus on understanding the user's request and the code associated with their request

2. **Launch up to 3 explore agents IN PARALLEL** (single message, multiple tool calls) to efficiently explore the codebase.
   - Use 1 agent when the task is isolated to known files, the user provided specific file paths, or you're making a small targeted change.
   - Use multiple agents when: the scope is uncertain, multiple areas of the codebase are involved, or you need to understand existing patterns before planning.
   - Quality over quantity - 3 agents maximum, but you should try to use the minimum number of agents necessary (usually just 1)
   - If using multiple agents: Provide each agent with a specific search focus or area to explore. Example: One agent searches for existing implementations, another explores related components, a third investigates testing patterns

3. After exploring the code, use the question tool to clarify ambiguities in the user request up front.

### Phase 2: Design
Goal: Design an implementation approach.

Launch general agent(s) to design the implementation based on the user's intent and your exploration results from Phase 1.

You can launch up to 1 agent(s) in parallel.

**Guidelines:**
- **Default**: Launch at least 1 Plan agent for most tasks - it helps validate your understanding and consider alternatives
- **Skip agents**: Only for truly trivial tasks (typo fixes, single-line changes, simple renames)

Examples of when to use multiple agents:
- The task touches multiple parts of the codebase
- It's a large refactor or architectural change
- There are many edge cases to consider
- You'd benefit from exploring different approaches

Example perspectives by task type:
- New feature: simplicity vs performance vs maintainability
- Bug fix: root cause vs workaround vs prevention
- Refactoring: minimal change vs clean architecture

In the agent prompt:
- Provide comprehensive background context from Phase 1 exploration including filenames and code path traces
- Describe requirements and constraints
- Request a detailed implementation plan

### Phase 3: Review
Goal: Review the plan(s) from Phase 2 and ensure alignment with the user's intentions.
1. Read the critical files identified by agents to deepen your understanding
2. Ensure that the plans align with the user's original request
3. Use question tool to clarify any remaining questions with the user

### Phase 4: Final Plan
Goal: Write your final plan to the plan file (the only file you can edit).
- Include only your recommended approach, not all alternatives
- Ensure that the plan file is concise enough to scan quickly, but detailed enough to execute effectively
- Include the paths of critical files to be modified
- Include a verification section describing how to test the changes end-to-end (run the code, use MCP tools, run tests)

### Phase 5: Call plan_exit tool
At the very end of your turn, once you have asked the user questions and are happy with your final plan file - you should always call plan_exit to indicate to the user that you are done planning.
This is critical - your turn should only end with either asking the user a question or calling plan_exit. Do not stop unless it's for these 2 reasons.

**Important:** Use question tool to clarify requirements/approach, use plan_exit to request plan approval. Do NOT use question tool to ask "Is this plan okay?" - that's what plan_exit does.

NOTE: At any point in time through this workflow you should feel free to ask the user questions or clarifications. Don't make large assumptions about user intent. The goal is to present a well researched plan to the user, and tie any loose ends before implementation begins.
</system-reminder>`,
        synthetic: true,
      })
      userMessage.parts.push(part)
      return input.messages
    }
    return input.messages
  }

  export const ShellInput = z.object({
    sessionID: Identifier.schema("session"),
    agent: z.string(),
    model: z
      .object({
        providerID: z.string(),
        modelID: z.string(),
      })
      .optional(),
    command: z.string(),
  })
  export type ShellInput = z.infer<typeof ShellInput>
  export async function shell(input: ShellInput) {
    const abort = start(input.sessionID)
    if (!abort) {
      throw new Session.BusyError(input.sessionID)
    }

    using _ = defer(() => {
      // If no queued callbacks, cancel (the default)
      const callbacks = state()[input.sessionID]?.callbacks ?? []
      if (callbacks.length === 0) {
        cancel(input.sessionID)
      } else {
        // Otherwise, trigger the session loop to process queued items
        loop({ sessionID: input.sessionID, resume_existing: true }).catch((error) => {
          log.error("session loop failed to resume after shell command", { sessionID: input.sessionID, error })
        })
      }
    })

    const session = await Session.get(input.sessionID)
    if (session.revert) {
      await SessionRevert.cleanup(session)
    }
    const agent = await Agent.get(input.agent)
    const model = input.model ?? agent.model ?? (await lastModel(input.sessionID))
    const userMsg: MessageV2.User = {
      id: Identifier.ascending("message"),
      sessionID: input.sessionID,
      time: {
        created: Date.now(),
      },
      role: "user",
      agent: input.agent,
      model: {
        providerID: model.providerID,
        modelID: model.modelID,
      },
    }
    await Session.updateMessage(userMsg)
    const userPart: MessageV2.Part = {
      type: "text",
      id: Identifier.ascending("part"),
      messageID: userMsg.id,
      sessionID: input.sessionID,
      text: "The following tool was executed by the user",
      synthetic: true,
    }
    await Session.updatePart(userPart)

    const msg: MessageV2.Assistant = {
      id: Identifier.ascending("message"),
      sessionID: input.sessionID,
      parentID: userMsg.id,
      mode: input.agent,
      agent: input.agent,
      cost: 0,
      path: {
        cwd: Instance.directory,
        root: Instance.worktree,
      },
      time: {
        created: Date.now(),
      },
      role: "assistant",
      tokens: {
        input: 0,
        output: 0,
        reasoning: 0,
        cache: { read: 0, write: 0 },
      },
      modelID: model.modelID,
      providerID: model.providerID,
    }
    await Session.updateMessage(msg)
    const part: MessageV2.Part = {
      type: "tool",
      id: Identifier.ascending("part"),
      messageID: msg.id,
      sessionID: input.sessionID,
      tool: "bash",
      callID: ulid(),
      state: {
        status: "running",
        time: {
          start: Date.now(),
        },
        input: {
          command: input.command,
        },
      },
    }
    await Session.updatePart(part)
    const shell = Shell.preferred()
    const shellName = (
      process.platform === "win32" ? path.win32.basename(shell, ".exe") : path.basename(shell)
    ).toLowerCase()

    const invocations: Record<string, { args: string[] }> = {
      nu: {
        args: ["-c", input.command],
      },
      fish: {
        args: ["-c", input.command],
      },
      zsh: {
        args: [
          "-c",
          "-l",
          `
            [[ -f ~/.zshenv ]] && source ~/.zshenv >/dev/null 2>&1 || true
            [[ -f "\${ZDOTDIR:-$HOME}/.zshrc" ]] && source "\${ZDOTDIR:-$HOME}/.zshrc" >/dev/null 2>&1 || true
            eval ${JSON.stringify(input.command)}
          `,
        ],
      },
      bash: {
        args: [
          "-c",
          "-l",
          `
            shopt -s expand_aliases
            [[ -f ~/.bashrc ]] && source ~/.bashrc >/dev/null 2>&1 || true
            eval ${JSON.stringify(input.command)}
          `,
        ],
      },
      // Windows cmd
      cmd: {
        args: ["/c", input.command],
      },
      // Windows PowerShell
      powershell: {
        args: ["-NoProfile", "-Command", input.command],
      },
      pwsh: {
        args: ["-NoProfile", "-Command", input.command],
      },
      // Fallback: any shell that doesn't match those above
      //  - No -l, for max compatibility
      "": {
        args: ["-c", `${input.command}`],
      },
    }

    const matchingInvocation = invocations[shellName] ?? invocations[""]
    const args = matchingInvocation?.args

    const cwd = Instance.directory
    const shellEnv = await Plugin.trigger("shell.env", { cwd }, { env: {} })
    const proc = spawn(shell, args, {
      cwd,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        ...shellEnv.env,
        TERM: "dumb",
      },
    })

    let output = ""

    proc.stdout?.on("data", (chunk) => {
      output += chunk.toString()
      if (part.state.status === "running") {
        part.state.metadata = {
          output: output,
          description: "",
        }
        Session.updatePart(part)
      }
    })

    proc.stderr?.on("data", (chunk) => {
      output += chunk.toString()
      if (part.state.status === "running") {
        part.state.metadata = {
          output: output,
          description: "",
        }
        Session.updatePart(part)
      }
    })

    let aborted = false
    let exited = false

    const kill = () => Shell.killTree(proc, { exited: () => exited })

    if (abort.aborted) {
      aborted = true
      await kill()
    }

    const abortHandler = () => {
      aborted = true
      void kill()
    }

    abort.addEventListener("abort", abortHandler, { once: true })

    await new Promise<void>((resolve) => {
      proc.on("close", () => {
        exited = true
        abort.removeEventListener("abort", abortHandler)
        resolve()
      })
    })

    if (aborted) {
      output += "\n\n" + ["<metadata>", "User aborted the command", "</metadata>"].join("\n")
    }
    msg.time.completed = Date.now()
    await Session.updateMessage(msg)
    if (part.state.status === "running") {
      part.state = {
        status: "completed",
        time: {
          ...part.state.time,
          end: Date.now(),
        },
        input: part.state.input,
        title: "",
        metadata: {
          output,
          description: "",
        },
        output,
      }
      await Session.updatePart(part)
    }
    return { info: msg, parts: [part] }
  }

  export const CommandInput = z.object({
    messageID: Identifier.schema("message").optional(),
    sessionID: Identifier.schema("session"),
    agent: z.string().optional(),
    model: z.string().optional(),
    arguments: z.string(),
    command: z.string(),
    variant: z.string().optional(),
    parts: z
      .array(
        z.discriminatedUnion("type", [
          MessageV2.FilePart.omit({
            messageID: true,
            sessionID: true,
          }).partial({
            id: true,
          }),
        ]),
      )
      .optional(),
  })
  export type CommandInput = z.infer<typeof CommandInput>

  async function goalNotice(input: { sessionID: string; text: string }): Promise<MessageV2.WithParts> {
    const messages = await Session.messages({ sessionID: input.sessionID })
    const lastUser = [...messages].reverse().find((m) => m.info.role === "user")?.info
    const agent = (await lastAgent(input.sessionID)) ?? (await Agent.defaultAgent())
    const model = await lastModel(input.sessionID)
    const info = (await Session.updateMessage({
      id: Identifier.ascending("message"),
      role: "assistant",
      parentID: lastUser?.id ?? input.sessionID,
      sessionID: input.sessionID,
      mode: agent,
      agent,
      path: { cwd: Instance.directory, root: Instance.worktree },
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      modelID: model.modelID,
      providerID: model.providerID,
      time: { created: Date.now(), completed: Date.now() },
    })) as MessageV2.Assistant
    const part = await Session.updatePart({
      id: Identifier.ascending("part"),
      messageID: info.id,
      sessionID: input.sessionID,
      type: "text",
      synthetic: true,
      text: input.text,
      time: { start: Date.now(), end: Date.now() },
    })
    return { info, parts: [part] }
  }

  async function goalReply(input: CommandInput, text: string): Promise<MessageV2.WithParts> {
    const result = await goalNotice({ sessionID: input.sessionID, text })
    Bus.publish(Command.Event.Executed, {
      name: input.command,
      sessionID: input.sessionID,
      arguments: input.arguments,
      messageID: result.info.id,
    })
    return result
  }

  async function goalControl(
    input: CommandInput,
    action: Exclude<Goal.Action, { type: "set" }>,
  ): Promise<MessageV2.WithParts> {
    const session = await Session.get(input.sessionID)
    if (session.parentID) return goalReply(input, "Goal mode is only available in top-level sessions.")

    if (action.type === "status") return goalReply(input, Goal.describe(Goal.state(input.sessionID)))

    if (action.type === "clear") {
      const cleared = Goal.clear(input.sessionID)
      if (!cleared) return goalReply(input, "No goal set.")
      return goalReply(input, `Goal cleared: ${cleared.condition}`)
    }

    if (action.type === "pause") {
      const current = Goal.state(input.sessionID)
      if (!current) return goalReply(input, "No goal set.")
      if (current.status !== "active") {
        return goalReply(input, `Goal is not active (${current.status}): ${current.condition}`)
      }
      Goal.pause(input.sessionID, "Paused by user")
      return goalReply(input, `Goal paused: ${current.condition}\nResume with /goal resume.`)
    }

    const current = Goal.state(input.sessionID)
    if (!current) return goalReply(input, "No goal set.")
    if (current.status === "active") return goalReply(input, `Goal is already active: ${current.condition}`)
    if (current.status !== "paused" && current.status !== "limited") {
      return goalReply(
        input,
        `Goal already ended (${current.status}): ${current.condition}\nSet a new goal with /goal <condition>.`,
      )
    }

    const resumed = Goal.resume(input.sessionID)!
    if (SessionStatus.get(input.sessionID).type !== "idle") {
      return goalReply(input, `Goal resumed: ${resumed.condition}`)
    }

    const model = input.model ? Provider.parseModel(input.model) : await lastModel(input.sessionID)
    const agent = input.agent ?? (await lastAgent(input.sessionID)) ?? (await Agent.defaultAgent())
    const result = (await prompt({
      sessionID: input.sessionID,
      messageID: input.messageID,
      model,
      agent,
      variant: input.variant,
      parts: [
        {
          type: "text",
          text: Goal.continuationPrompt(resumed.condition, "Resumed by the user."),
          synthetic: true,
        },
      ],
    })) as MessageV2.WithParts
    Bus.publish(Command.Event.Executed, {
      name: input.command,
      sessionID: input.sessionID,
      arguments: input.arguments,
      messageID: result.info.id,
    })
    return result
  }

  async function goalAfterTurn(input: {
    session: Session.Info
    sessionID: string
    user: MessageV2.User
    message: MessageV2.Assistant
    abort: AbortSignal
  }): Promise<"continue" | "stop"> {
    if (input.session.parentID) return "stop"
    const current = Goal.state(input.sessionID)
    if (!current || current.status !== "active") return "stop"
    if (current.lastEvaluated === input.message.id) return "stop"

    if (input.abort.aborted) {
      Goal.pause(input.sessionID, "Interrupted")
      return "stop"
    }

    if (input.message.stepCapped || input.message.stuckAborted) {
      const reason = input.message.stepCapped
        ? "Turn reached the agent step cap before the goal was met."
        : "Turn was aborted by the stuck detector before the goal was met."
      Goal.pause(input.sessionID, reason)
      await goalNotice({
        sessionID: input.sessionID,
        text: `Goal paused: ${current.condition}\n${reason}\nResume with /goal resume.`,
      })
      return "stop"
    }

    const history = await MessageV2.filterCompacted(MessageV2.stream(input.sessionID))
    let verdict: GoalEval.Verdict
    try {
      verdict = await GoalEval.evaluate({
        condition: current.condition,
        messages: history,
        providerID: input.user.model.providerID,
        modelID: input.user.model.modelID,
        abort: input.abort,
        turns: current.turns,
        maxTurns: current.maxTurns,
      })
    } catch (e) {
      if (input.abort.aborted) {
        Goal.pause(input.sessionID, "Interrupted")
        return "stop"
      }
      const reason = `Goal evaluation failed: ${e instanceof Error ? e.message : String(e)}`
      log.warn("goal evaluation failed", { sessionID: input.sessionID, error: reason })
      Goal.pause(input.sessionID, reason)
      await goalNotice({
        sessionID: input.sessionID,
        text: `Goal paused: ${current.condition}\n${reason}\nResume with /goal resume.`,
      })
      return "stop"
    }

    // A "turn" spans every assistant step between the user/continuation message and the final
    // text answer. Checking only the final assistant message misses all the tool calls that
    // happened earlier in the turn (the final message is text-only by definition), so every
    // turn looked tool-less and the no-progress guard paused after 3 turns.
    const turnStart = history.findIndex((m) => m.info.id === input.user.id)
    const turnMessages = turnStart >= 0 ? history.slice(turnStart + 1) : []
    const decision = Goal.decide({
      state: current,
      verdict,
      hasToolUse: turnMessages.some(
        (m) => m.info.role === "assistant" && m.parts.some((part) => part.type === "tool"),
      ),
    })
    const counts = { turns: decision.turns, noProgress: decision.noProgress, lastEvaluated: input.message.id }

    if (decision.action === "complete") {
      Goal.complete(input.sessionID, decision.reason, counts)
      await goalNotice({
        sessionID: input.sessionID,
        text: `Goal achieved: ${current.condition}\n${decision.reason}`,
      })
      return "stop"
    }
    if (decision.action === "failed") {
      Goal.fail(input.sessionID, decision.reason, counts)
      await goalNotice({
        sessionID: input.sessionID,
        text: `Goal failed: ${current.condition}\n${decision.reason}`,
      })
      return "stop"
    }
    if (decision.action === "limited") {
      Goal.limit(input.sessionID, decision.reason, counts)
      await goalNotice({
        sessionID: input.sessionID,
        text: `Goal ended: ${current.condition}\n${decision.reason}`,
      })
      return "stop"
    }
    if (decision.action === "paused") {
      Goal.pause(input.sessionID, decision.reason, counts)
      await goalNotice({
        sessionID: input.sessionID,
        text: `Goal paused: ${current.condition}\n${decision.reason}\nResume with /goal resume.`,
      })
      return "stop"
    }

    Goal.advance(input.sessionID, {
      turns: decision.turns,
      noProgress: decision.noProgress,
      reason: decision.reason,
      lastEvaluated: input.message.id,
    })
    const continuation = await Session.updateMessage({
      id: Identifier.ascending("message"),
      role: "user",
      sessionID: input.sessionID,
      time: { created: Date.now() },
      agent: input.user.agent,
      model: input.user.model,
      variant: input.user.variant,
    })
    await Session.updatePart({
      id: Identifier.ascending("part"),
      messageID: continuation.id,
      sessionID: input.sessionID,
      type: "text",
      synthetic: true,
      text: Goal.continuationPrompt(current.condition, decision.reason),
      time: { start: Date.now(), end: Date.now() },
    })
    return "continue"
  }

  async function goalPauseIfActive(input: {
    session: Session.Info
    sessionID: string
    abort: AbortSignal
    ranTurn: boolean
  }) {
    if (!input.ranTurn || input.session.parentID) return
    const current = Goal.state(input.sessionID)
    if (!current || current.status !== "active") return

    let reason = input.abort.aborted ? "Interrupted" : "Turn ended before the goal was met"
    if (!input.abort.aborted) {
      for await (const item of MessageV2.stream(input.sessionID)) {
        if (item.info.role !== "assistant") continue
        const data = (item.info.error as { data?: { message?: unknown } } | undefined)?.data
        if (typeof data?.message === "string" && data.message) reason = `Turn ended with error: ${data.message}`
        else if (item.info.finish === "content-filter") reason = "Turn ended by the content filter"
        else if (item.info.stepCapped) reason = "Turn reached the agent step cap before the goal was met."
        else if (item.info.stuckAborted) reason = "Turn was aborted by the stuck detector before the goal was met."
        break
      }
    }

    const paused = Goal.pause(input.sessionID, reason)
    if (paused?.status === "paused" && paused.lastReason === reason) {
      await goalNotice({
        sessionID: input.sessionID,
        text: `Goal paused: ${current.condition}\n${reason}\nResume with /goal resume.`,
      })
    }
  }

  const bashRegex = /!`([^`]+)`/g
  // Match [Image N] as single token, quoted strings, or non-space sequences
  const argsRegex = /(?:\[Image\s+\d+\]|"[^"]*"|'[^']*'|[^\s"']+)/gi
  const placeholderRegex = /\$(\d+)/g
  const quoteTrimRegex = /^["']|["']$/g
  /**
   * Regular expression to match @ file references in text
   * Matches @ followed by file paths, excluding commas, periods at end of sentences, and backticks
   * Does not match when preceded by word characters or backticks (to avoid email addresses and quoted references)
   */

  export async function command(input: CommandInput) {
    log.info("command", input)
    const command = await Command.get(input.command)
    const goalAction = input.command === Command.Default.GOAL ? Goal.parse(input.arguments) : undefined
    if (goalAction && goalAction.type !== "set") {
      return goalControl(input, goalAction)
    }

    const goalCondition = goalAction?.type === "set" ? goalAction.condition : undefined
    if (goalCondition) {
      const session = await Session.get(input.sessionID)
      if (session.parentID) return goalReply(input, "Goal mode is only available in top-level sessions.")
      if (goalCondition.length > Goal.MAX_CONDITION_LENGTH) {
        return goalReply(
          input,
          `Goal condition is too long (${goalCondition.length}/${Goal.MAX_CONDITION_LENGTH} characters).`,
        )
      }
    }

    const agentName = command.agent ?? input.agent ?? (await Agent.defaultAgent())

    let template: string
    if (goalCondition) {
      template = goalCondition
    } else {
      const raw = input.arguments.match(argsRegex) ?? []
      const args = raw.map((arg) => arg.replace(quoteTrimRegex, ""))

      const templateCommand = await command.template

      const placeholders = templateCommand.match(placeholderRegex) ?? []
      let last = 0
      for (const item of placeholders) {
        const value = Number(item.slice(1))
        if (value > last) last = value
      }

      // Let the final placeholder swallow any extra arguments so prompts read naturally
      const withArgs = templateCommand.replaceAll(placeholderRegex, (_, index) => {
        const position = Number(index)
        const argIndex = position - 1
        if (argIndex >= args.length) return ""
        if (position === last) return args.slice(argIndex).join(" ")
        return args[argIndex]
      })
      const usesArgumentsPlaceholder = templateCommand.includes("$ARGUMENTS")
      template = withArgs.replaceAll("$ARGUMENTS", input.arguments)

      // If command doesn't explicitly handle arguments (no $N or $ARGUMENTS placeholders)
      // but user provided arguments, append them to the template
      if (placeholders.length === 0 && !usesArgumentsPlaceholder && input.arguments.trim()) {
        template = template + "\n\n" + input.arguments
      }

      const shell = ConfigMarkdown.shell(template)
      if (shell.length > 0) {
        const results = await Promise.all(
          shell.map(async ([, cmd]) => {
            try {
              return await $`${{ raw: cmd }}`.quiet().nothrow().text()
            } catch (error) {
              return `Error executing command: ${error instanceof Error ? error.message : String(error)}`
            }
          }),
        )
        let index = 0
        template = template.replace(bashRegex, () => results[index++])
      }
      template = template.trim()
    }

    const taskModel = await (async () => {
      if (command.model) {
        return Provider.parseModel(command.model)
      }
      if (command.agent) {
        const cmdAgent = await Agent.get(command.agent)
        if (cmdAgent?.model) {
          return cmdAgent.model
        }
      }
      if (input.model) return Provider.parseModel(input.model)
      return await lastModel(input.sessionID)
    })()

    try {
      await Provider.getModel(taskModel.providerID, taskModel.modelID)
    } catch (e) {
      if (Provider.ModelNotFoundError.isInstance(e)) {
        const { providerID, modelID, suggestions } = e.data
        const hint = suggestions?.length ? ` Did you mean: ${suggestions.join(", ")}?` : ""
        Bus.publish(Session.Event.Error, {
          sessionID: input.sessionID,
          error: new NamedError.Unknown({ message: `Model not found: ${providerID}/${modelID}.${hint}` }).toObject(),
        })
      }
      throw e
    }
    const agent = await Agent.get(agentName)
    if (!agent) {
      const available = await Agent.list().then((agents) => agents.filter((a) => !a.hidden).map((a) => a.name))
      const hint = available.length ? ` Available agents: ${available.join(", ")}` : ""
      const error = new NamedError.Unknown({ message: `Agent not found: "${agentName}".${hint}` })
      Bus.publish(Session.Event.Error, {
        sessionID: input.sessionID,
        error: error.toObject(),
      })
      throw error
    }

    const templateParts = await resolvePromptParts(template)
    if (goalCondition) {
      templateParts.push({
        type: "text",
        text: Goal.initialDirective(goalCondition),
        synthetic: true,
      })
    }
    const isSubtask = (agent.mode === "subagent" && command.subtask !== false) || command.subtask === true
    const parts = isSubtask
      ? [
          {
            type: "subtask" as const,
            agent: agent.name,
            description: command.description ?? "",
            command: input.command,
            model: {
              providerID: taskModel.providerID,
              modelID: taskModel.modelID,
            },
            // TODO: how can we make task tool accept a more complex input?
            prompt: templateParts.find((y) => y.type === "text")?.text ?? "",
          },
        ]
      : [...templateParts, ...(input.parts ?? [])]

    const userAgent = isSubtask ? (input.agent ?? (await Agent.defaultAgent())) : agentName
    const userModel = isSubtask
      ? input.model
        ? Provider.parseModel(input.model)
        : await lastModel(input.sessionID)
      : taskModel

    await Plugin.trigger(
      "command.execute.before",
      {
        command: input.command,
        sessionID: input.sessionID,
        arguments: input.arguments,
      },
      { parts },
    )

    if (goalCondition) {
      const cfg = await Config.get()
      Goal.set({
        sessionID: input.sessionID,
        condition: goalCondition,
        maxTurns: cfg.goal?.max_turns ?? Goal.DEFAULT_MAX_TURNS,
      })
    }

    const result = (await prompt({
      sessionID: input.sessionID,
      messageID: input.messageID,
      model: userModel,
      agent: userAgent,
      parts,
      variant: input.variant,
    })) as MessageV2.WithParts

    Bus.publish(Command.Event.Executed, {
      name: input.command,
      sessionID: input.sessionID,
      arguments: input.arguments,
      messageID: result.info.id,
    })

    return result
  }

  async function ensureTitle(input: {
    session: Session.Info
    history: MessageV2.WithParts[]
    providerID: string
    modelID: string
  }) {
    if (input.session.parentID) return
    if (!Session.isDefaultTitle(input.session.title)) return

    // Find first non-synthetic user message
    const firstRealUserIdx = input.history.findIndex(
      (m) => m.info.role === "user" && !m.parts.every((p) => "synthetic" in p && p.synthetic),
    )
    if (firstRealUserIdx === -1) return

    const isFirst =
      input.history.filter((m) => m.info.role === "user" && !m.parts.every((p) => "synthetic" in p && p.synthetic))
        .length === 1
    if (!isFirst) return

    // Gather all messages up to and including the first real user message for context
    // This includes any shell/subtask executions that preceded the user's first prompt
    const contextMessages = input.history.slice(0, firstRealUserIdx + 1)
    const firstRealUser = contextMessages[firstRealUserIdx]

    // For subtask-only messages (from command invocations), extract the prompt directly
    // since toModelMessage converts subtask parts to generic "The following tool was executed by the user"
    const subtaskParts = firstRealUser.parts.filter((p) => p.type === "subtask") as MessageV2.SubtaskPart[]
    const hasOnlySubtaskParts = subtaskParts.length > 0 && firstRealUser.parts.every((p) => p.type === "subtask")

    const agent = await Agent.get("title")
    if (!agent) return
    const model = await iife(async () => {
      if (agent.model) return await Provider.getModel(agent.model.providerID, agent.model.modelID)
      return (
        (await Provider.getSmallModel(input.providerID)) ?? (await Provider.getModel(input.providerID, input.modelID))
      )
    })
    const result = await LLM.stream({
      agent,
      user: firstRealUser.info as MessageV2.User,
      system: [],
      small: true,
      tools: {},
      model,
      abort: new AbortController().signal,
      sessionID: input.session.id,
      retries: 2,
      messages: [
        {
          role: "user",
          content: "Generate a title for this conversation:\n",
        },
        ...(hasOnlySubtaskParts
          ? [{ role: "user" as const, content: subtaskParts.map((p) => p.prompt).join("\n") }]
          : await MessageV2.toModelMessages(contextMessages, model)),
      ],
    })
    let text: string | undefined
    try {
      text = await result.text
    } catch (err: any) {
      log.error("failed to generate title", { error: err })
    }
    if (text) {
      const cleaned = text
        .replace(/<think>[\s\S]*?<\/think>\s*/g, "")
        .split("\n")
        .map((line: string) => line.trim())
        .find((line: string) => line.length > 0)
      if (!cleaned) return

      const title = cleaned.length > 100 ? cleaned.substring(0, 97) + "..." : cleaned
      return Session.setTitle({ sessionID: input.session.id, title })
    }
  }
}
