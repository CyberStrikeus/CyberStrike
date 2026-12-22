import { describe, expect, test } from "bun:test"
import { WebInspect } from "../../../src/session/web/web-inspect"

// The new-credential cross-identity retest flags only endpoints worth re-testing AS a new identity.
// The discriminator is EVIDENCE (was it reached behind auth / does it reference an object / does it
// mutate state), NOT a URL-shape guess — so an RBAC-gated resource with a plain path is NOT missed.
const meta = (e: Partial<WebInspect.EndpointMeta>): WebInspect.EndpointMeta => ({
  keyHash: "k",
  method: "GET",
  path: "/",
  contentType: "text/html",
  hasQuery: false,
  hasBody: false,
  authenticated: false,
  ...e,
})

describe("WebInspect.isCrossIdentityRelevant", () => {
  test("an endpoint reached BEHIND AUTH is relevant even with a plain, object-less path (RBAC blog)", () => {
    // A /blog that was crawled WITH a credential — it may be an authenticated, RBAC-gated CMS surface.
    // Path shape alone would wrongly skip it; the `authenticated` evidence keeps it in.
    expect(WebInspect.isCrossIdentityRelevant(meta({ path: "/blog", authenticated: true }))).toBe(true)
  })

  test("an ANONYMOUS, read-only, object-less public page is NOT relevant (nothing to test cross-identity)", () => {
    expect(WebInspect.isCrossIdentityRelevant(meta({ path: "/blog", authenticated: false }))).toBe(false)
    expect(WebInspect.isCrossIdentityRelevant(meta({ path: "/pricing", method: "HEAD", authenticated: false }))).toBe(false)
  })

  test("object-referencing endpoints are relevant (API / {id} / UUID / query / body)", () => {
    expect(WebInspect.isCrossIdentityRelevant(meta({ path: "/api/v1/invoices/123" }))).toBe(true)
    expect(WebInspect.isCrossIdentityRelevant(meta({ path: "/customers/{slug}" }))).toBe(true)
    expect(WebInspect.isCrossIdentityRelevant(meta({ path: "/search", hasQuery: true }))).toBe(true)
  })

  test("a state-changing method is relevant even without an object or auth (can a lower role write?)", () => {
    expect(WebInspect.isCrossIdentityRelevant(meta({ path: "/subscribe", method: "POST" }))).toBe(true)
    expect(WebInspect.isCrossIdentityRelevant(meta({ path: "/blog", method: "DELETE" }))).toBe(true)
  })

  test("a static asset is never relevant", () => {
    expect(WebInspect.isCrossIdentityRelevant(meta({ path: "/assets/app.js", authenticated: true }))).toBe(false)
    expect(WebInspect.isCrossIdentityRelevant(meta({ path: "/logo.png", contentType: "image/png" }))).toBe(false)
  })
})
