import { convertToModelMessages } from "ai"
import { expect, test } from "bun:test"
import { Token } from "../../src/util/token"

const data = "QUJD".repeat(500_000)
const url = "data:image/png;base64," + data
const file = { type: "file", mediaType: "image/png", data: url }
const media = { type: "media", mediaType: "image/png", data }
const user = { role: "user", content: [file] }
const next = { role: "user", content: [{ type: "text", text: "next?" }] }
const limit = 99_072 * 0.95

test("pasted image stays below the pre-flight threshold on subsequent turns (#146)", () => {
  expect(Token.estimateMessages([user])).toBeLessThan(limit)
  expect(Token.estimateMessages([user, next])).toBeLessThan(limit)
  expect(file.data).toBe(url)
})

test("tool results count raw media without a data URI prefix (#155)", () => {
  const output = { type: "content", value: [{ type: "text", text: "ok" }, media] }
  const messages = [{ role: "tool", content: [{ type: "tool-result", output }] }]
  expect(Token.estimateMessages(messages)).toBeLessThan(limit)
  expect(media.data).toBe(data)
})

test("mixed attachments each cost one allowance, plus the wrapper and system text", () => {
  const parts = [media, file, { ...media, data: "YQ==" }]
  const empty = parts.map((part) => ({ ...part, data: "" }))
  const system = "instructions"
  expect(Token.estimateMessages(parts, system)).toBe(4800 + Token.estimate(JSON.stringify(empty) + system))
})

test("compaction budgets stored file URLs without charging for encoded bytes", () => {
  const history = { parts: [{ type: "file", mime: "image/png", url }] }
  expect(Token.estimateMessages(history)).toBeLessThan(limit)
  expect(Token.estimateMessages(history)).toBeGreaterThanOrEqual(1600)
})

test("literal URLs and base64 in prose, system text or unrelated data still consume context", () => {
  const messages = [
    { type: "text", text: url },
    { type: "json", data },
  ]
  expect(Token.estimateMessages(messages, url)).toBe(Math.round((JSON.stringify(messages).length + url.length) / 3.5))
  expect(Token.estimate(url)).toBeGreaterThan(limit)
  expect(Token.estimate("a".repeat(330), "deepseek")).toBe(100)
})

test("remote, empty and malformed payloads retain the text estimate", () => {
  const parts = [
    { ...file, data: "https://example.org/image" },
    { ...media, data: "" },
    { ...media, data: "not base64!" },
  ]
  expect(Token.estimateMessages(parts)).toBe(Token.estimate(JSON.stringify(parts)))
})

test("a serialization failure does not charge for partially visited attachments", () => {
  const parts: unknown[] = [file]
  parts.push(parts)
  expect(Token.estimateMessages(parts)).toBe(Token.estimate("[unserializable]"))
})

test("SDK conversion preserves the image but only its allowance enters the estimate", async () => {
  const messages = await convertToModelMessages([
    { role: "user", parts: [{ type: "file", mediaType: "image/png", url }] },
  ])
  expect(Token.estimateMessages(messages)).toBeLessThan(limit)
  expect(messages[0]?.content).toMatchObject([{ type: "file", data: url }])
})

test("a large text turn still exceeds the limit even alongside media", () => {
  const text = { type: "text", text: "x".repeat(350_000) }
  expect(Token.estimateMessages([{ role: "user", content: [file, text] }])).toBeGreaterThan(limit)
})
