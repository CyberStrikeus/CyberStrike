import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import path from "path"
import { Instance } from "../../src/project/instance"
import { Session } from "../../src/session"
import { SessionPrompt } from "../../src/session/prompt"
import { Command } from "../../src/command"
import { Goal } from "../../src/session/goal"
import * as GoalEval from "../../src/session/goal-eval"
import { Bus } from "../../src/bus"
import { MessageV2 } from "../../src/session/message-v2"
import { tmpdir } from "../fixture/fixture"

type Capture = {
  url: URL
  body: Record<string, unknown>
}

const state = {
  server: null as ReturnType<typeof Bun.serve> | null,
  queue: [] as Array<{ path: string; response: Response; resolve: (value: Capture) => void }>,
  handler: null as ((url: URL, body: Record<string, unknown>) => Response | Promise<Response>) | null,
}

function deferred<T>() {
  const result = {} as { promise: Promise<T>; resolve: (value: T) => void }
  result.promise = new Promise((resolve) => {
    result.resolve = resolve
  })
  return result
}

function waitRequest(pathname: string, response: Response) {
  const pending = deferred<Capture>()
  state.queue.push({ path: pathname, response, resolve: pending.resolve })
  return pending.promise
}

beforeAll(() => {
  state.server = Bun.serve({
    port: 0,
    async fetch(req) {
      const next = state.queue.shift()
      if (!next) {
        if (!state.handler) return new Response("unexpected request", { status: 500 })
        const url = new URL(req.url)
        const body = (await req.json()) as Record<string, unknown>
        return state.handler(url, body)
      }
      const url = new URL(req.url)
      const body = (await req.json()) as Record<string, unknown>
      next.resolve({ url, body })
      if (!url.pathname.endsWith(next.path)) return new Response("not found", { status: 404 })
      return next.response
    },
  })
})

beforeEach(() => {
  state.queue.length = 0
  state.handler = null
})

afterAll(() => {
  state.server?.stop()
})

function createEventStream(chunks: unknown[], includeDone = false) {
  const lines = chunks.map((chunk) => `data: ${typeof chunk === "string" ? chunk : JSON.stringify(chunk)}`)
  if (includeDone) lines.push("data: [DONE]")
  const payload = lines.join("\n\n") + "\n\n"
  const encoder = new TextEncoder()
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(payload))
      controller.close()
    },
  })
}

function textResponse(text: string) {
  return new Response(
    createEventStream(
      [
        {
          id: "chatcmpl-1",
          object: "chat.completion.chunk",
          choices: [{ index: 0, delta: { role: "assistant" } }],
        },
        {
          id: "chatcmpl-1",
          object: "chat.completion.chunk",
          choices: [{ index: 0, delta: { content: text } }],
        },
        {
          id: "chatcmpl-1",
          object: "chat.completion.chunk",
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        },
      ],
      true,
    ),
    { status: 200, headers: { "Content-Type": "text/event-stream" } },
  )
}

function toolInvocationResponse(tool: string, input: unknown, callID = "call_1") {
  const args = JSON.stringify(input)
  return new Response(
    createEventStream(
      [
        {
          id: "chatcmpl-1",
          object: "chat.completion.chunk",
          choices: [
            {
              index: 0,
              delta: {
                role: "assistant",
                tool_calls: [
                  {
                    index: 0,
                    id: callID,
                    type: "function",
                    function: { name: tool, arguments: args },
                  },
                ],
              },
            },
          ],
        },
        {
          id: "chatcmpl-1",
          object: "chat.completion.chunk",
          choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        },
      ],
      true,
    ),
    { status: 200, headers: { "Content-Type": "text/event-stream" } },
  )
}

function toolCallResponse(verdict: GoalEval.Verdict) {
  return toolInvocationResponse("evaluate_goal", verdict)
}

function userMessage(id: string, text: string): MessageV2.WithParts {
  return {
    info: {
      id,
      sessionID: "s",
      role: "user",
      time: { created: 1 },
      agent: "build",
      model: { providerID: "p", modelID: "m" },
    } satisfies MessageV2.User,
    parts: [
      {
        id: `${id}-p`,
        messageID: id,
        sessionID: "s",
        type: "text",
        text,
      } satisfies MessageV2.TextPart,
    ],
  }
}

function assistantMessage(id: string, parts: MessageV2.Part[]): MessageV2.WithParts {
  return {
    info: {
      id,
      sessionID: "s",
      role: "assistant",
      time: { created: 1 },
      parentID: "u1",
      modelID: "m",
      providerID: "p",
      mode: "build",
      agent: "build",
      path: { cwd: "/", root: "/" },
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    } satisfies MessageV2.Assistant,
    parts,
  }
}

describe("Goal.parse", () => {
  test("parses status and lifecycle subcommands", () => {
    expect(Goal.parse("")).toEqual({ type: "status" })
    expect(Goal.parse("  status  ")).toEqual({ type: "status" })
    expect(Goal.parse("pause")).toEqual({ type: "pause" })
    expect(Goal.parse("RESUME")).toEqual({ type: "resume" })
    for (const alias of ["clear", "stop", "off", "reset", "none", "cancel"]) {
      expect(Goal.parse(alias)).toEqual({ type: "clear" })
    }
  })

  test("treats anything else as a condition", () => {
    expect(Goal.parse("  all tests pass  ")).toEqual({ type: "set", condition: "all tests pass" })
    expect(Goal.parse("pause the background job\nand report back")).toEqual({
      type: "set",
      condition: "pause the background job\nand report back",
    })
  })
})

describe("Goal.decide", () => {
  const state = (overrides: Partial<Goal.State> = {}): Goal.State => ({
    condition: "tests pass",
    status: "active",
    turns: 0,
    maxTurns: 20,
    timeStarted: Date.now(),
    noProgress: 0,
    ...overrides,
  })

  test("marks met and impossible verdicts as terminal", () => {
    expect(Goal.decide({ state: state(), verdict: { verdict: "met", reason: "ok" }, hasToolUse: true })).toMatchObject({
      action: "complete",
      turns: 1,
      reason: "ok",
    })
    expect(
      Goal.decide({ state: state(), verdict: { verdict: "impossible", reason: "blocked" }, hasToolUse: true }),
    ).toMatchObject({ action: "failed", reason: "blocked" })
    expect(
      Goal.decide({ state: state(), verdict: { verdict: "limited", reason: "stop rule" }, hasToolUse: true }),
    ).toMatchObject({ action: "limited", reason: "stop rule" })
  })

  test("continues on not_met and resets no-progress when tools are used", () => {
    const decision = Goal.decide({
      state: state({ turns: 1, noProgress: 2 }),
      verdict: { verdict: "not_met", reason: "fix failing test" },
      hasToolUse: true,
    })
    expect(decision).toEqual({
      action: "continue",
      turns: 2,
      noProgress: 0,
      reason: "fix failing test",
    })
  })

  test("pauses after three consecutive tool-less turns", () => {
    const first = Goal.decide({
      state: state({ turns: 1, noProgress: 0 }),
      verdict: { verdict: "not_met", reason: "no evidence" },
      hasToolUse: false,
    })
    expect(first).toMatchObject({ action: "continue", turns: 2, noProgress: 1 })
    const second = Goal.decide({
      state: state({ turns: 2, noProgress: 1 }),
      verdict: { verdict: "not_met", reason: "still no evidence" },
      hasToolUse: false,
    })
    expect(second).toMatchObject({ action: "continue", turns: 3, noProgress: 2 })
    const third = Goal.decide({
      state: state({ turns: 3, noProgress: 2 }),
      verdict: { verdict: "not_met", reason: "still nothing" },
      hasToolUse: false,
    })
    expect(third).toMatchObject({ action: "paused", turns: 4, noProgress: 3 })
  })

  test("ends when max turns is reached", () => {
    const decision = Goal.decide({
      state: state({ turns: 4, maxTurns: 5 }),
      verdict: { verdict: "not_met", reason: "still working" },
      hasToolUse: true,
    })
    expect(decision).toMatchObject({ action: "limited", turns: 5 })
    expect(decision.reason).toContain("Reached max turns (5)")
  })
})

describe("GoalEval.buildTranscript", () => {
  test("includes user text, assistant text, and tool evidence", () => {
    const messages = [
      userMessage("u1", "Run the tests"),
      assistantMessage("a1", [
        {
          id: "a1-t",
          messageID: "a1",
          sessionID: "s",
          type: "text",
          text: "Running the suite now.",
        } satisfies MessageV2.TextPart,
        {
          id: "a1-tool",
          messageID: "a1",
          sessionID: "s",
          type: "tool",
          callID: "call-1",
          tool: "bash",
          state: {
            status: "completed",
            input: { command: "bun test" },
            output: "5 pass, 0 fail",
            title: "bun test",
            metadata: {},
            time: { start: 1, end: 2 },
          },
        } satisfies MessageV2.ToolPart,
      ]),
    ]

    const transcript = GoalEval.buildTranscript(messages)
    expect(transcript).toContain("[User]")
    expect(transcript).toContain("Run the tests")
    expect(transcript).toContain("[Assistant]")
    expect(transcript).toContain("Running the suite now.")
    expect(transcript).toContain("[Tool bash]")
    expect(transcript).toContain('"command":"bun test"')
    expect(transcript).toContain("5 pass, 0 fail")
  })

  test("keeps the newest content under a small budget", () => {
    const old = userMessage("u1", "old " + "x".repeat(500))
    const latest = userMessage("u2", "latest evidence")
    const transcript = GoalEval.buildTranscript([old, latest], 100)
    expect(transcript).toContain("latest evidence")
    expect(transcript.length).toBeLessThanOrEqual(160)
  })
})

describe("GoalEval.evaluate", () => {
  test("returns the forced evaluate_goal tool call verdict", async () => {
    const server = state.server
    if (!server) throw new Error("Server not initialized")
    const providerID = "alibaba"
    const modelID = "qwen-plus"
    const pending = waitRequest(
      "/chat/completions",
      toolCallResponse({ verdict: "not_met", reason: "Tests have not been run yet." }),
    )

    await using tmp = await tmpdir({
      init: async (dir) => {
        await Bun.write(
          path.join(dir, "cyberstrike.json"),
          JSON.stringify({
            $schema: "https://cyberstrike.io/config.json",
            enabled_providers: [providerID],
            provider: {
              [providerID]: {
                options: {
                  apiKey: "test-key",
                  baseURL: `${server.url.origin}/v1`,
                },
              },
            },
          }),
        )
      },
    })

    await Instance.provide({
      directory: tmp.path,
      fn: async () => {
        const verdict = await GoalEval.evaluate({
          condition: "all tests pass",
          messages: [],
          providerID,
          modelID,
          abort: new AbortController().signal,
          turns: 1,
          maxTurns: 5,
        })
        expect(verdict).toEqual({ verdict: "not_met", reason: "Tests have not been run yet." })
      },
    })

    const capture = await pending
    expect(capture.url.pathname.startsWith("/v1/")).toBe(true)
    expect(capture.url.pathname.endsWith("/chat/completions")).toBe(true)
    expect(capture.body.tool_choice).toBe("required")
    const tools = JSON.stringify(capture.body.tools)
    expect(tools).toContain("evaluate_goal")
  })
})

describe("Goal state", () => {
  test("persists lifecycle transitions and publishes events", async () => {
    await using tmp = await tmpdir({ git: true })
    await Instance.provide({
      directory: tmp.path,
      fn: async () => {
        const session = await Session.create({})
        const events: Array<Goal.Info | null> = []
        const unsub = Bus.subscribe(Goal.Event.Updated, (event) => {
          if (event.properties.sessionID === session.id) events.push(event.properties.goal)
        })

        const created = Goal.set({ sessionID: session.id, condition: "  tests pass  ", maxTurns: 5 })
        expect(created).toMatchObject({
          condition: "tests pass",
          status: "active",
          turns: 0,
          maxTurns: 5,
          noProgress: 0,
        })
        expect(Goal.get(session.id)?.condition).toBe("tests pass")
        expect(events.at(-1)?.status).toBe("active")

        Goal.advance(session.id, {
          turns: 2,
          noProgress: 1,
          reason: "still failing",
          lastEvaluated: "msg-1",
        })
        expect(Goal.state(session.id)).toMatchObject({
          turns: 2,
          noProgress: 1,
          lastReason: "still failing",
          lastEvaluated: "msg-1",
        })

        const paused = Goal.pause(session.id, "Paused by user")
        expect(paused?.status).toBe("paused")
        expect(Goal.pause(session.id, "ignored")).toMatchObject({ status: "paused", lastReason: "Paused by user" })

        const resumed = Goal.resume(session.id)
        expect(resumed).toMatchObject({ status: "active", turns: 0, noProgress: 0 })

        Goal.complete(session.id, "done", { turns: 3, noProgress: 0, lastEvaluated: "msg-2" })
        expect(Goal.get(session.id)).toMatchObject({
          status: "complete",
          turns: 3,
          lastReason: "done",
        })
        expect(Goal.get(session.id)?.timeCompleted).toBeDefined()

        const cleared = Goal.clear(session.id)
        expect(cleared?.condition).toBe("tests pass")
        expect(Goal.get(session.id)).toBeUndefined()
        expect(events.at(-1)).toBeNull()

        unsub()
        await Session.remove(session.id)
      },
    })
  })

  test("cascades deletion with the session", async () => {
    await using tmp = await tmpdir({ git: true })
    await Instance.provide({
      directory: tmp.path,
      fn: async () => {
        const session = await Session.create({})
        Goal.set({ sessionID: session.id, condition: "tests pass" })
        await Session.remove(session.id)
        expect(Goal.get(session.id)).toBeUndefined()
      },
    })
  })
})

describe("Goal.describe", () => {
  test("formats status for missing and active goals", () => {
    expect(Goal.describe()).toContain("No goal set")
    const state: Goal.State = {
      condition: "tests pass",
      status: "active",
      turns: 2,
      maxTurns: 20,
      lastReason: "one failing test",
      timeStarted: Date.now() - 5_000,
      noProgress: 0,
    }
    const text = Goal.describe(state)
    expect(text).toContain("Goal: tests pass")
    expect(text).toContain("Status: active (active)")
    expect(text).toContain("Turns evaluated: 2/20")
    expect(text).toContain("Last reason: one failing test")
  })
})

describe("/goal command", () => {
  test("is listed as a built-in command", async () => {
    await using tmp = await tmpdir({ git: true })
    await Instance.provide({
      directory: tmp.path,
      fn: async () => {
        const commands = await Command.list()
        const goal = commands.find((command) => command.name === "goal")
        expect(goal).toBeDefined()
        expect(goal?.source).toBe("command")
      },
    })
  })

  test("handles status, pause, and clear without calling a model", async () => {
    const prev = process.env.OPENAI_API_KEY
    process.env.OPENAI_API_KEY = "test-openai-key"
    try {
      await using tmp = await tmpdir({ git: true })
      await Instance.provide({
        directory: tmp.path,
        fn: async () => {
          const session = await Session.create({})

          const status = await SessionPrompt.command({
            sessionID: session.id,
            command: "goal",
            arguments: "",
          })
          expect(status.parts.some((part) => part.type === "text" && part.text.includes("No goal set"))).toBe(true)

          Goal.set({ sessionID: session.id, condition: "tests pass", maxTurns: 5 })
          const pause = await SessionPrompt.command({
            sessionID: session.id,
            command: "goal",
            arguments: "pause",
          })
          expect(pause.parts.some((part) => part.type === "text" && part.text.includes("Goal paused"))).toBe(true)
          expect(Goal.get(session.id)?.status).toBe("paused")

          const clear = await SessionPrompt.command({
            sessionID: session.id,
            command: "goal",
            arguments: "clear",
          })
          expect(clear.parts.some((part) => part.type === "text" && part.text.includes("Goal cleared: tests pass"))).toBe(
            true,
          )
          expect(Goal.get(session.id)).toBeUndefined()

          await Session.remove(session.id)
        },
      })
    } finally {
      if (prev === undefined) delete process.env.OPENAI_API_KEY
      else process.env.OPENAI_API_KEY = prev
    }
  })

  test("rejects conditions over the length limit", async () => {
    const prev = process.env.OPENAI_API_KEY
    process.env.OPENAI_API_KEY = "test-openai-key"
    try {
      await using tmp = await tmpdir({ git: true })
      await Instance.provide({
        directory: tmp.path,
        fn: async () => {
          const session = await Session.create({})
          const reply = await SessionPrompt.command({
            sessionID: session.id,
            command: "goal",
            arguments: "x".repeat(Goal.MAX_CONDITION_LENGTH + 1),
          })
          expect(reply.parts.some((part) => part.type === "text" && part.text.includes("too long"))).toBe(true)
          expect(Goal.get(session.id)).toBeUndefined()
          await Session.remove(session.id)
        },
      })
    } finally {
      if (prev === undefined) delete process.env.OPENAI_API_KEY
      else process.env.OPENAI_API_KEY = prev
    }
  })

  test("loops turns until the evaluator reports the goal met", async () => {
    const server = state.server
    if (!server) throw new Error("Server not initialized")
    const providerID = "alibaba"
    const modelID = "qwen-plus"
    let mainRequests = 0
    let evaluatorRequests = 0
    state.handler = (url, body) => {
      if (!url.pathname.endsWith("/chat/completions")) return new Response("not found", { status: 404 })
      const tools = JSON.stringify(body.tools ?? {})
      if (tools.includes("evaluate_goal")) {
        evaluatorRequests++
        return toolCallResponse(
          evaluatorRequests === 1
            ? { verdict: "not_met", reason: "No test evidence yet." }
            : { verdict: "met", reason: "Tests now pass." },
        )
      }
      const list = Array.isArray(body.tools) ? body.tools : []
      if (list.length === 0) return textResponse("ok")
      mainRequests++
      return textResponse(mainRequests === 1 ? "Working on it." : "All tests pass now.")
    }

    await using tmp = await tmpdir({
      git: true,
      init: async (dir) => {
        await Bun.write(
          path.join(dir, "cyberstrike.json"),
          JSON.stringify({
            $schema: "https://cyberstrike.io/config.json",
            enabled_providers: [providerID],
            provider: {
              [providerID]: {
                options: {
                  apiKey: "test-key",
                  baseURL: `${server.url.origin}/v1`,
                },
              },
            },
          }),
        )
      },
    })

    await Instance.provide({
      directory: tmp.path,
      fn: async () => {
        const session = await Session.create({})
        const result = await SessionPrompt.command({
          sessionID: session.id,
          command: "goal",
          arguments: "all tests pass",
          agent: "cyberstrike",
          model: `${providerID}/${modelID}`,
        })

        expect(result).toBeDefined()
        expect(mainRequests).toBe(2)
        expect(evaluatorRequests).toBe(2)
        expect(Goal.get(session.id)).toMatchObject({
          condition: "all tests pass",
          status: "complete",
          turns: 2,
          lastReason: "Tests now pass.",
        })

        const messages = await Session.messages({ sessionID: session.id })
        const userMessages = messages.filter((m) => m.info.role === "user")
        expect(userMessages).toHaveLength(2)
        const continuation = userMessages.find((m) =>
          m.parts.some((part) => part.type === "text" && part.synthetic && part.text.includes("No test evidence yet.")),
        )
        expect(continuation).toBeDefined()
        const notice = messages.find((m) =>
          m.parts.some((part) => part.type === "text" && part.text.includes("Goal achieved")),
        )
        expect(notice).toBeDefined()

        await Session.remove(session.id)
      },
    })
  })

  test("counts tool use from earlier steps of the turn, not just the final text answer", async () => {
    const server = state.server
    if (!server) throw new Error("Server not initialized")
    const providerID = "alibaba"
    const modelID = "qwen-plus"
    let mainRequests = 0
    let evaluatorRequests = 0
    state.handler = (url, body) => {
      if (!url.pathname.endsWith("/chat/completions")) return new Response("not found", { status: 404 })
      const tools = JSON.stringify(body.tools ?? {})
      if (tools.includes("evaluate_goal")) {
        evaluatorRequests++
        return toolCallResponse(
          evaluatorRequests < 4
            ? { verdict: "not_met", reason: `Not done yet (${evaluatorRequests}).` }
            : { verdict: "met", reason: "Finished on turn 4." },
        )
      }
      const list = Array.isArray(body.tools) ? body.tools : []
      if (list.length === 0) return textResponse("ok")
      mainRequests++
      // Every turn: call a tool, then finish the turn with a plain-text answer.
      if (mainRequests % 2 === 1) {
        return toolInvocationResponse("list", { path: "." }, `call_${mainRequests}`)
      }
      return textResponse(`Finished work for turn ${mainRequests / 2}.`)
    }

    await using tmp = await tmpdir({
      git: true,
      init: async (dir) => {
        await Bun.write(
          path.join(dir, "cyberstrike.json"),
          JSON.stringify({
            $schema: "https://cyberstrike.io/config.json",
            enabled_providers: [providerID],
            provider: {
              [providerID]: {
                options: {
                  apiKey: "test-key",
                  baseURL: `${server.url.origin}/v1`,
                },
              },
            },
          }),
        )
      },
    })

    await Instance.provide({
      directory: tmp.path,
      fn: async () => {
        const session = await Session.create({})
        await SessionPrompt.command({
          sessionID: session.id,
          command: "goal",
          arguments: "all tests pass",
          agent: "cyberstrike",
          model: `${providerID}/${modelID}`,
        })

        // Without counting earlier tool steps this paused at turn 3 (no-progress guard).
        expect(mainRequests).toBe(8)
        expect(evaluatorRequests).toBe(4)
        expect(Goal.get(session.id)).toMatchObject({
          condition: "all tests pass",
          status: "complete",
          turns: 4,
          lastReason: "Finished on turn 4.",
        })

        // Let the fire-and-forget session title/summary task settle before deleting the session.
        await Bun.sleep(200)
        await Session.remove(session.id)
      },
    })
  })
})
