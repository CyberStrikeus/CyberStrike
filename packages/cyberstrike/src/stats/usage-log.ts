import { appendFile, mkdir, readFile } from "fs/promises"
import path from "path"
import { Global } from "../global"

// Durable, append-only per-step usage log. One JSON line per model step-finish, written OUTSIDE the
// session database so the record survives the session being deleted. This is the source of truth for
// "which agent burned how many tokens / how much" over time — the session DB loses that history the
// moment a session is deleted, which is exactly when we most need it for a cost post-mortem.
export namespace UsageLog {
  const dir = path.join(Global.Path.data, "stats")
  const file = path.join(dir, "usage.jsonl")
  let ready: Promise<unknown> | undefined

  export interface Tokens {
    input: number
    output: number
    reasoning: number
    cache: { read: number; write: number }
  }

  export interface Entry {
    ts: number
    sessionID: string
    agent?: string
    providerID?: string
    modelID?: string
    tokens: Tokens
    cost: number
  }

  // Append one record. Fire-and-forget from the model loop: NEVER throws — a logging failure must
  // never break a response. Each call is one `appendFile` (true append, not read-modify-write).
  export async function record(entry: Entry): Promise<void> {
    try {
      ready ??= mkdir(dir, { recursive: true })
      await ready
      await appendFile(file, JSON.stringify(entry) + "\n")
    } catch {
      // swallow — usage logging is best-effort
    }
  }

  // Parse raw JSONL into entries, tolerant of blank and torn/partial lines (pure — testable).
  export function parse(raw: string): Entry[] {
    const out: Entry[] = []
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue
      try {
        out.push(JSON.parse(line) as Entry)
      } catch {
        // skip a torn/partial line
      }
    }
    return out
  }

  // Read the durable log back (for `stats --log`), tolerant of a partially-written trailing line.
  export async function read(): Promise<Entry[]> {
    try {
      return parse(await readFile(file, "utf8"))
    } catch {
      return []
    }
  }

  export function path_(): string {
    return file
  }
}
