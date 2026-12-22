import { beforeEach, describe, expect, test } from "bun:test"
import { WebScope } from "../../../src/session/web/scope"

beforeEach(() => WebScope._reset())

describe("WebScope.registrable", () => {
  test("derives the registrable domain (incl. two-part TLDs)", () => {
    expect(WebScope.registrable("demo.example.com")).toBe("example.com")
    expect(WebScope.registrable("github.com")).toBe("github.com")
    expect(WebScope.registrable("x.com")).toBe("x.com")
    expect(WebScope.registrable("shop.example.co.uk")).toBe("example.co.uk")
  })
})

describe("WebScope.expand — third-party CDNs are denied, the customer's other domains are not", () => {
  test("a denylisted CDN is NOT auto-expanded into scope", () => {
    WebScope.ensure("s", "https://app.example.com/")
    // the in-scope page loads an asset from a denylisted CDN — it must NOT pull that CDN into scope.
    expect(WebScope.expand("s", "cdn.alocdn.com")).toBe(false)
    expect(WebScope.allowed("s", "https://alocdn.com/WEB-INF/")).toBe(false)
  })

  test("ad / tracking / marketing SaaS an in-scope page loads are NOT auto-expanded", () => {
    WebScope.ensure("s", "https://app.example.com/")
    // The registrable domains behind the hosts a real engagement's page pulled in (LiveIntent, ip-api,
    // Reddit, Courier, HubSpot forms, RevenueHero, usbrowserspeed). None is the target — none expands.
    for (const host of [
      "rp.liadm.com", "idx.liadm.com", "pro.ip-api.com", "alb.reddit.com", "inbox.courier.com",
      "forms-na2.hscollectedforms.net", "app.revenuehero.io", "a.usbrowserspeed.com", "analytics.google.com",
    ]) {
      expect(WebScope.expand("s", host)).toBe(false)
      expect(WebScope.allowed("s", `https://${host}/x`)).toBe(false)
    }
  })

  test("the customer's OWN other domain still auto-expands (not denied)", () => {
    WebScope.ensure("s", "https://app.example.com/")
    expect(WebScope.expand("s", "api.example-staging.net")).toBe(true) // different registrable, still theirs
    expect(WebScope.allowed("s", "https://api.example-staging.net/v1")).toBe(true)
  })

  test("the denylist gates AUTO-EXPAND only — a denylisted domain given as EXPLICIT scope is testable", () => {
    // Testing cloudflare.com itself (it is the engagement target): the denylist must NOT block it.
    WebScope.ensure("s", "https://cloudflare.com/")
    expect(WebScope.allowed("s", "https://cloudflare.com/x")).toBe(true)
    expect(WebScope.allowed("s", "https://dash.cloudflare.com/x")).toBe(true) // subdomain
    // Same via an explicit pattern (another denylisted domain as a declared target).
    WebScope.ensure("s2", "https://app.example.com/", ["*.facebook.com"])
    expect(WebScope.allowed("s2", "https://graph.facebook.com/me")).toBe(true)
  })
})

describe("WebScope.allowed", () => {
  test("same domain + subdomains in scope; external + non-http out", () => {
    WebScope.ensure("s", "http://demo.example.com/login.jsp")
    expect(WebScope.allowed("s", "http://demo.example.com/account")).toBe(true)
    expect(WebScope.allowed("s", "https://app.example.com/x")).toBe(true) // subdomain, same registrable
    expect(WebScope.allowed("s", "https://github.com/HCL/AltoroJ")).toBe(false) // the real bug
    expect(WebScope.allowed("s", "mailto:a@b.com")).toBe(false)
    expect(WebScope.allowed("s", "javascript:void(0)")).toBe(false)
  })

  test("explicit patterns widen scope; ensure is idempotent (first origin wins)", () => {
    WebScope.ensure("s", "http://a.example.com/", ["*.partner.org"])
    expect(WebScope.allowed("s", "https://x.partner.org/y")).toBe(true)
    expect(WebScope.allowed("s", "https://other.net/")).toBe(false)
    WebScope.ensure("s", "https://github.com/") // ignored — already set
    expect(WebScope.allowed("s", "https://github.com/")).toBe(false)
  })

  test("no scope set → allowed (don't block un-scoped/manual use)", () => {
    expect(WebScope.allowed("fresh", "https://anything.com/")).toBe(true)
  })

  test("label renders the scope as *.domain (+ patterns)", () => {
    WebScope.ensure("s", "http://demo.example.com/")
    expect(WebScope.label("s")).toBe("*.example.com")
    WebScope.ensure("s2", "http://a.example.com/", ["*.partner.org"])
    expect(WebScope.label("s2")).toBe("*.example.com, *.partner.org")
  })
})
