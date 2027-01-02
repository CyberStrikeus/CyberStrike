import { BusEvent } from "@/bus/bus-event"
import { Bus } from "@/bus"
import z from "zod"
import { Database, eq } from "../storage/db"
import { GoalTable } from "./session.sql"

export namespace Goal {
  export const MAX_CONDITION_LENGTH = 4000
  export const DEFAULT_MAX_TURNS = 20
  export const NO_PROGRESS_LIMIT = 3

  export const Status = z.enum(["active", "paused", "complete", "failed", "limited"])
  export type Status = z.infer<typeof Status>

  export const Info = z
    .object({
      condition: z.string(),
      status: Status,
      turns: z.number(),
      maxTurns: z.number(),
      lastReason: z.string().optional(),
      timeStarted: z.number(),
      timeCompleted: z.number().optional(),
    })
    .meta({
      ref: "Goal",
    })
  export type Info = z.infer<typeof Info>

  export type State = Info & {
    noProgress: number
    lastEvaluated?: string
  }

  export const Event = {
    Updated: BusEvent.define(
      "goal.updated",
      z.object({
        sessionID: z.string(),
        goal: Info.nullable(),
      }),
    ),
  }

  export type Action =
    | { type: "set"; condition: string }
    | { type: "status" }
    | { type: "pause" }
    | { type: "resume" }
    | { type: "clear" }

  export type Verdict = {
    verdict: "met" | "not_met" | "impossible" | "limited"
    reason: string
  }

  export type Decision =
    | { action: "complete"; turns: number; noProgress: number; reason: string }
    | { action: "failed"; turns: number; noProgress: number; reason: string }
    | { action: "limited"; turns: number; noProgress: number; reason: string }
    | { action: "paused"; turns: number; noProgress: number; reason: string }
    | { action: "continue"; turns: number; noProgress: number; reason: string }

  type Row = typeof GoalTable.$inferSelect

  function toInfo(row: Row): Info {
    return {
      condition: row.condition,
      status: row.status as Status,
      turns: row.turns,
      maxTurns: row.max_turns,
      lastReason: row.last_reason ?? undefined,
      timeStarted: row.time_started,
      timeCompleted: row.time_completed ?? undefined,
    }
  }

  function toState(row: Row): State {
    return {
      ...toInfo(row),
      noProgress: row.no_progress,
      lastEvaluated: row.last_evaluated ?? undefined,
    }
  }

  function row(sessionID: string) {
    return Database.use((db) => db.select().from(GoalTable).where(eq(GoalTable.session_id, sessionID)).get())
  }

  export function state(sessionID: string): State | undefined {
    const match = row(sessionID)
    return match ? toState(match) : undefined
  }

  export function get(sessionID: string): Info | undefined {
    const match = row(sessionID)
    return match ? toInfo(match) : undefined
  }

  function save(sessionID: string, patch: Partial<typeof GoalTable.$inferInsert>): State | undefined {
    const updated = Database.use((db) =>
      db
        .update(GoalTable)
        .set({ ...patch, time_updated: Date.now() })
        .where(eq(GoalTable.session_id, sessionID))
        .returning()
        .get(),
    )
    if (!updated) return undefined
    Bus.publish(Event.Updated, { sessionID, goal: toInfo(updated) })
    return toState(updated)
  }

  export function set(input: { sessionID: string; condition: string; maxTurns?: number }): State {
    const now = Date.now()
    const maxTurns = input.maxTurns ?? DEFAULT_MAX_TURNS
    const condition = input.condition.trim()
    Database.use((db) => {
      db.insert(GoalTable)
        .values({
          session_id: input.sessionID,
          condition,
          status: "active",
          turns: 0,
          max_turns: maxTurns,
          no_progress: 0,
          last_reason: null,
          last_evaluated: null,
          time_started: now,
          time_completed: null,
          time_created: now,
          time_updated: now,
        })
        .onConflictDoUpdate({
          target: GoalTable.session_id,
          set: {
            condition,
            status: "active",
            turns: 0,
            max_turns: maxTurns,
            no_progress: 0,
            last_reason: null,
            last_evaluated: null,
            time_started: now,
            time_completed: null,
            time_updated: now,
          },
        })
        .run()
    })
    const match = row(input.sessionID)!
    Bus.publish(Event.Updated, { sessionID: input.sessionID, goal: toInfo(match) })
    return toState(match)
  }

  type Counts = { turns: number; noProgress: number; lastEvaluated?: string }

  function settle(
    sessionID: string,
    status: "complete" | "failed" | "limited" | "paused",
    reason: string,
    counts?: Counts,
  ): State | undefined {
    return save(sessionID, {
      status,
      last_reason: reason,
      ...(status === "paused" ? {} : { time_completed: Date.now() }),
      ...(counts
        ? {
            turns: counts.turns,
            no_progress: counts.noProgress,
            ...(counts.lastEvaluated ? { last_evaluated: counts.lastEvaluated } : {}),
          }
        : {}),
    })
  }

  export function pause(sessionID: string, reason: string, counts?: Counts): State | undefined {
    const current = state(sessionID)
    if (!current || current.status !== "active") return current
    return settle(sessionID, "paused", reason, counts)
  }

  export function resume(sessionID: string): State | undefined {
    const current = state(sessionID)
    if (!current) return undefined
    if (current.status !== "paused" && current.status !== "limited") return current
    return save(sessionID, {
      status: "active",
      turns: 0,
      no_progress: 0,
      time_completed: null,
    })
  }

  export function complete(sessionID: string, reason: string, counts?: Counts): State | undefined {
    return settle(sessionID, "complete", reason, counts)
  }

  export function fail(sessionID: string, reason: string, counts?: Counts): State | undefined {
    return settle(sessionID, "failed", reason, counts)
  }

  export function limit(sessionID: string, reason: string, counts?: Counts): State | undefined {
    return settle(sessionID, "limited", reason, counts)
  }

  export function advance(
    sessionID: string,
    input: { turns: number; noProgress: number; reason: string; lastEvaluated: string },
  ): State | undefined {
    return save(sessionID, {
      turns: input.turns,
      no_progress: input.noProgress,
      last_reason: input.reason,
      last_evaluated: input.lastEvaluated,
    })
  }

  export function clear(sessionID: string): State | undefined {
    const current = state(sessionID)
    if (!current) return undefined
    Database.use((db) => db.delete(GoalTable).where(eq(GoalTable.session_id, sessionID)).run())
    Bus.publish(Event.Updated, { sessionID, goal: null })
    return current
  }

  export function parse(input: string): Action {
    const trimmed = input.trim()
    if (!trimmed) return { type: "status" }
    const word = trimmed.toLowerCase()
    if (word === "status") return { type: "status" }
    if (word === "pause") return { type: "pause" }
    if (word === "resume") return { type: "resume" }
    if (["clear", "stop", "off", "reset", "none", "cancel"].includes(word)) return { type: "clear" }
    return { type: "set", condition: trimmed }
  }

  export function decide(input: { state: State; verdict: Verdict; hasToolUse: boolean }): Decision {
    const turns = input.state.turns + 1
    const noProgress = input.hasToolUse ? 0 : input.state.noProgress + 1
    const counts = { turns, noProgress }
    const reason = input.verdict.reason

    if (input.verdict.verdict === "met") return { action: "complete", ...counts, reason }
    if (input.verdict.verdict === "impossible") return { action: "failed", ...counts, reason }
    if (input.verdict.verdict === "limited") return { action: "limited", ...counts, reason }
    if (turns >= input.state.maxTurns) {
      return { action: "limited", ...counts, reason: `Reached max turns (${input.state.maxTurns}): ${reason}` }
    }
    if (noProgress >= NO_PROGRESS_LIMIT) {
      return {
        action: "paused",
        ...counts,
        reason: `No tool use for ${NO_PROGRESS_LIMIT} consecutive turns: ${reason}`,
      }
    }
    return { action: "continue", ...counts, reason }
  }

  export function initialDirective(condition: string): string {
    return [
      "[Goal mode] Work autonomously until the following completion condition is met:",
      condition,
      "",
      "Use tools and commands to make progress, and verify results with concrete evidence. Do not stop until the condition is met or you are truly blocked. A separate evaluator checks the condition after each turn.",
    ].join("\n")
  }

  export function continuationPrompt(condition: string, reason: string): string {
    return [
      "[Goal mode] The goal is not yet met. Continue working toward the completion condition:",
      condition,
      "",
      `Evaluator feedback: ${reason}`,
      "",
      "Use tools to make progress and address the feedback. Verify your work with concrete evidence. Do not repeat work that is already complete.",
    ].join("\n")
  }

  export function formatDuration(ms: number): string {
    const sec = Math.max(0, Math.round(ms / 1000))
    if (sec < 60) return `${sec}s`
    const min = Math.floor(sec / 60)
    if (min < 60) return `${min}m ${sec % 60}s`
    const hrs = Math.floor(min / 60)
    return `${hrs}h ${min % 60}m`
  }

  export function describe(current?: State): string {
    if (!current) return "No goal set. Use /goal <condition> to set one."
    const labels: Record<Status, string> = {
      active: "active",
      paused: "paused",
      complete: "achieved",
      failed: "failed",
      limited: "ended",
    }
    const elapsed = (current.timeCompleted ?? Date.now()) - current.timeStarted
    const lines = [
      `Goal: ${current.condition}`,
      `Status: ${labels[current.status]} (${current.status})`,
      `Turns evaluated: ${current.turns}/${current.maxTurns}`,
      `Elapsed: ${formatDuration(elapsed)}`,
    ]
    if (current.lastReason) lines.push(`Last reason: ${current.lastReason}`)
    if (current.status === "active") lines.push("Pause with /goal pause, or clear with /goal clear.")
    if (current.status === "paused" || current.status === "limited") {
      lines.push("Resume with /goal resume, or clear with /goal clear.")
    }
    return lines.join("\n")
  }
}
