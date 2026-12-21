import { describe, expect, test } from "bun:test"
import { parseRawRequest } from "../../../src/session/normalize/parser"
import { extractOperation } from "../../../src/session/normalize/protocol"

const ACTION_ID = "7f4d1c2e9b8a6305d1f0c4b7e2a9d835"

function serverAction(body: string, action: string, path = "/dashboard/settings"): string {
  return [
    `POST ${path} HTTP/1.1`,
    "host: app.example.com",
    "content-type: text/plain;charset=UTF-8",
    "accept: text/x-component",
    `next-action: ${action}`,
    "next-router-state-tree: %5B%22%22%2C%7B%22children%22%3A%5B%22settings%22%5D%7D%5D",
    "",
    body,
  ].join("\n")
}

describe("parser.parseRawRequest — Next.js Server Actions", () => {
  test("next-action header yields a nextjs-action operation", () => {
    const p = parseRawRequest({ raw: serverAction(`["$K1"]`, ACTION_ID), scheme: "https" })
    expect(p.protocol).toBe("nextjs-action")
    expect(p.operation).toBe(`next-action:${ACTION_ID.slice(0, 8)}`)
    expect(p.opKeyHash).toBeDefined()
  })

  test("same action with a different RSC body keeps the same identity", () => {
    const a = parseRawRequest({ raw: serverAction(`["$K1",{"email":"a@example.com"}]`, ACTION_ID), scheme: "https" })
    const b = parseRawRequest({ raw: serverAction(`["$K1",{"email":"b@example.com"}]`, ACTION_ID), scheme: "https" })
    expect(a.opKeyHash).toBe(b.opKeyHash)
  })

  test("distinct actions on the same page URL stay distinct", () => {
    const a = parseRawRequest({ raw: serverAction(`["$K1"]`, ACTION_ID), scheme: "https" })
    const b = parseRawRequest({ raw: serverAction(`["$K1"]`, "0123456789abcdef0123456789abcdef"), scheme: "https" })
    expect(a.opKeyHash).not.toBe(b.opKeyHash)
  })

  test("the same action id on a different path does not collapse", () => {
    const a = parseRawRequest({ raw: serverAction(`["$K1"]`, ACTION_ID, "/dashboard/settings"), scheme: "https" })
    const b = parseRawRequest({ raw: serverAction(`["$K1"]`, ACTION_ID, "/dashboard/billing"), scheme: "https" })
    expect(a.opKeyHash).not.toBe(b.opKeyHash)
  })

  test("no next-action header stays plain REST", () => {
    const raw = ["POST /api/items HTTP/1.1", "host: app.example.com", "content-type: application/json", "", '{"a":1}'].join("\n")
    const p = parseRawRequest({ raw, scheme: "https" })
    expect(p.protocol).toBeUndefined()
    expect(p.opKeyHash).toBeUndefined()
  })

  test("blank next-action header is ignored", () => {
    expect(extractOperation({ method: "POST", nextAction: "   " })).toBeUndefined()
  })
})
