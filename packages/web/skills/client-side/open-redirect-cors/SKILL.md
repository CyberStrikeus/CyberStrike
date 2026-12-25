---
name: open-redirect-and-cors
category: client-side
description: WSTG 4.11 — test client-side trust bugs that need no server injection. Open redirect (a param that sends the browser to an attacker URL) and CORS misconfiguration (an origin reflected into Access-Control-Allow-Origin with credentials, letting any site read authed responses). Both are proven by a single crafted request + reading the response headers/Location.
cwe_ids: [CWE-601, CWE-942, CWE-346]
owasp_id: WSTG-CLNT
applies_to:
  tech: []
  methods: []
  endpoint: [has_params, is_api]   # redirect params; API/credentialed endpoints for CORS
  auth: any
  scope: endpoint
---

# Open Redirect & CORS Misconfiguration (WSTG 4.11)

Two client-side trust bugs that don't need injection — just a request and a careful read of the response:
the `Location` header (open redirect) or the `Access-Control-Allow-*` headers (CORS). Both are about **who
the server trusts to redirect to, or to read its responses** — and both are proven in one replay.

# When this applies

- **Open redirect:** any endpoint with a param that influences a redirect — `redirect`, `next`, `url`,
  `return`, `returnUrl`, `dest`, `continue`, `callback`, `redirect_uri`, `goto`, `rurl`, login/logout flows.
- **CORS:** any endpoint that returns `Access-Control-Allow-Origin` — especially authenticated/API routes
  that return user data.

# 1. Open redirect

- For each redirect-influencing param, replace its value with an **external** absolute URL
  (`https://evil.example/`) and `http_replay`. Read the `Location` header (and any meta-refresh / JS
  `location=` in the body): if the browser would be sent off-site to your host, that's an open redirect.
- Try the bypasses that defeat naive "same-site" checks: `//evil.example`, `https:evil.example`,
  `/\evil.example`, `https://trusted@evil.example`, `https://trusted.evil.example`, whitespace/encoding.
- Highest impact when the redirect param is in an **auth flow** (`redirect_uri`, SSO `next`) — it turns
  into token/code theft, not just phishing.

# 2. CORS misconfiguration

- Replay the request with an attacker `Origin: https://evil.example` header and read the response:
  - `Access-Control-Allow-Origin: https://evil.example` (your origin **reflected**) **AND**
    `Access-Control-Allow-Credentials: true` → **any site can read this authed response.** Finding.
  - `Access-Control-Allow-Origin: *` on a credentialed/authed endpoint → misconfig (browsers block `*` +
    credentials, but `*` on sensitive data is still wrong; reflection+creds is the real bug).
  - `Origin: null` reflected with credentials (sandboxed-iframe origin) → also exploitable.
- Confirm it's data worth stealing: the endpoint must return something sensitive (user/account data) under
  the victim's session for the finding to have impact.

# How to test (tools)

- `http_replay` / `http_replay_raw` — set the redirect param / the `Origin` header, read `Location` and
  `Access-Control-Allow-Origin`/`-Credentials` verbatim. Header-level evidence; no injection needed.
- `inject_probe` (`open-redirect`) — sweep redirect params with the external-URL + bypass set.

# How to report

- **Open redirect:** report the param + the replay whose `Location` points to the attacker host; higher
  severity in an auth/OAuth flow (token theft) than a bare marketing redirect.
- **CORS:** report the endpoint, the `Origin: evil` request and the reflected `ACAO: evil` +
  `ACAC: true` response, and note the sensitive data readable. Reflection-with-credentials = the finding;
  a bare `*` with no credentials and no sensitive data is informational.
- A redirect param that strictly stays on-site (all bypasses held) and a CORS policy that does not reflect
  arbitrary origins are **clean** — record covered with what was tried.
