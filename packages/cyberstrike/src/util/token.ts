import { safeStringify } from "./safe-stringify"

export namespace Token {
  const RATIOS: Record<string, number> & { default: number } = {
    anthropic: 3.5,
    openai: 3.5,
    deepseek: 3.3,
    google: 3.5,
    default: 3.5,
  }

  const ATTACHMENT_TOKENS = 1600
  const DATA_URI = /^data:[^,]+;base64,[A-Za-z0-9+/]+={0,2}$/i
  const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

  export function estimate(input: string, providerID?: string): number {
    const ratio = RATIOS[providerID ?? "default"] ?? RATIOS["default"]
    return Math.max(0, Math.round((input || "").length / ratio))
  }

  // Omit encoded bytes only in the estimate. Never rewrite the request or
  // discount base64 examples in ordinary text, tool logs or the system prompt.
  export function estimateMessages(messages: unknown, system = "") {
    let attachments = 0
    const text = safeStringify(messages, function (this: Record<string, unknown>, key, value) {
      if (typeof value !== "string") return value
      // Stored file parts use url; converted user messages use data.
      const file = this.type === "file" && (key === "url" || key === "data") && DATA_URI.test(value)
      // MessageV2.toModelMessages strips the URI prefix for native tool media.
      const media = this.type === "media" && key === "data" && typeof this.mediaType === "string" && BASE64.test(value)
      if (!file && !media) return value
      attachments++
      return ""
    })
    if (text === "[unserializable]") return estimate(text + system)
    return estimate(text + system) + attachments * ATTACHMENT_TOKENS
  }
}
