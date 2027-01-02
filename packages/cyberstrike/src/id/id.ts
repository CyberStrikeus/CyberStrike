import z from "zod"
import { randomBytes } from "crypto"

export namespace Identifier {
  const prefixes = {
    session: "ses",
    message: "msg",
    permission: "per",
    question: "que",
    user: "usr",
    part: "prt",
    pty: "pty",
    tool: "tool",
    vulnerability: "vul",
    request: "req",
    request_observation: "rob",
    coverage_note: "cov",
    skill_coverage: "skcv",
    skill_usage: "skus",
    target_profile: "tprof",
    web_credential: "wcr",
    web_role: "wrl",
    web_js: "wjs",
    web_object: "wob",
    web_object_value: "wov",
    web_ui_observation: "wuo",
    web_function: "wfn",
    inspection: "isp",
    web_canary: "wcn",
    web_signal: "wsg",
    endpoint_template: "ept",
    intel_entry: "int",
    vrt_check: "vrc",
    methodology_phase: "mph",
    chain_candidate: "chn",
    agent_performance: "apf",
    validation_violation: "vvl",
    cloud_asset: "cas",
    cloud_edge: "ced",
    cloud_exposure: "cex",
  } as const

  export function schema(prefix: keyof typeof prefixes) {
    return z.string().startsWith(prefixes[prefix])
  }

  const LENGTH = 26

  // State for monotonic ID generation
  let lastTimestamp = 0
  let counter = 0

  export function ascending(prefix: keyof typeof prefixes, given?: string) {
    return generateID(prefix, false, given)
  }

  export function descending(prefix: keyof typeof prefixes, given?: string) {
    return generateID(prefix, true, given)
  }

  function generateID(prefix: keyof typeof prefixes, descending: boolean, given?: string): string {
    if (!given) {
      return create(prefix, descending)
    }

    if (!given.startsWith(prefixes[prefix])) {
      throw new Error(`ID ${given} does not start with ${prefixes[prefix]}`)
    }
    return given
  }

  function randomBase62(length: number): string {
    const chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
    const limit = 256 - (256 % chars.length)
    let result = ""
    while (result.length < length) {
      const bytes = randomBytes(length - result.length)
      for (const b of bytes) {
        if (b < limit) result += chars[b % chars.length]
        if (result.length === length) break
      }
    }
    return result
  }

  export function create(prefix: keyof typeof prefixes, descending: boolean, timestamp?: number): string {
    const currentTimestamp = timestamp ?? Date.now()

    if (currentTimestamp !== lastTimestamp) {
      lastTimestamp = currentTimestamp
      counter = 0
    }
    counter++

    let now = BigInt(currentTimestamp) * BigInt(0x1000) + BigInt(counter)

    now = descending ? ~now : now

    const timeBytes = Buffer.alloc(6)
    for (let i = 0; i < 6; i++) {
      timeBytes[i] = Number((now >> BigInt(40 - 8 * i)) & BigInt(0xff))
    }

    return prefixes[prefix] + "_" + timeBytes.toString("hex") + randomBase62(LENGTH - 12)
  }

  /** Extract timestamp from an ascending ID. Does not work with descending IDs. */
  export function timestamp(id: string): number {
    const prefix = id.split("_")[0]
    const hex = id.slice(prefix.length + 1, prefix.length + 13)
    const encoded = BigInt("0x" + hex)
    return Number(encoded / BigInt(0x1000))
  }
}
