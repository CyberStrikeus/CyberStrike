---
name: broken-access-control
category: authorization
description: WSTG 4.5 — test every object-bearing and privileged endpoint for IDOR/BOLA, missing function-level authorization (BFLA), and missing authentication. Replay each request as a different identity and with auth stripped, and walk neighbouring object ids, to prove who can reach what.
cwe_ids: [CWE-639, CWE-862, CWE-285, CWE-284]
owasp_id: WSTG-ATHZ
applies_to:
  tech: []                         # authorization is not a stack property — any backend
  methods: []                      # GET reads leak objects; writes cross function/role boundaries
  endpoint: [has_id, has_params, has_body, is_api]   # anything that references or mutates an object
  auth: any                        # test authed endpoints for IDOR/BFLA AND whether they work anonymously
  scope: endpoint
---

# Broken Access Control — who can reach what (WSTG 4.5)

Access control is the #1 web risk and the one a scanner cannot see: nothing is *malformed*: the request
is well-formed, the server answers 200, and the only bug is that **this identity should not have gotten
that answer.** You prove it by replaying the same request as a *different* identity (or none) and
comparing what comes back. The engine already records which identities reached each endpoint
(`vortex_cross_role`, the access matrix) — your job is to turn those observations into proven findings.

# When this applies

Every endpoint that references an object (an id in the path/query/body), takes parameters, or is an API
route — authenticated or not. You test two directions on each: can a *lower* identity reach it (missing
auth / BFLA), and can one identity reach *another's* object (IDOR/BOLA).

# The checks

## 1. Missing authentication (unauthenticated-reach)
For every endpoint you only saw under an authenticated session, **replay it with the session cookie /
Authorization header stripped** (`http_replay` dropping the auth header). A 200 with real data = the
endpoint has no auth gate. Compare body size/shape against the authed response — a redirect to login or a
401/403 is the correct behaviour; real data is the finding.

## 2. IDOR / BOLA — object-level authorization
For every object id you see (numeric, UUID, slug in path/query/body):
- **Enumerate neighbours.** Numeric `…/123` → try `122`, `124`, a known other-tenant id. A *distinct*
  object in the response (different owner, different data) = BOLA/IDOR. Identical/empty/403 = held.
- **Cross-identity replay.** Take identity A's request for *A's* object and replay it as identity B
  (`http_replay` swapping B's auth). If B gets A's object, that is cross-tenant IDOR.
- UUIDs/slugs are not a control — if one leaks anywhere in the corpus (`vortex_where_value`), try it.

## 3. BFLA — function-level authorization
Admin/privileged *functions* (delete, approve, role-change, export, `/admin`, `/internal`) reached from a
low-privilege or anonymous identity. Replay the privileged request under the lower identity; a success =
missing function-level authorization. Also try method swaps (GET→POST/PUT/DELETE) the UI never exposes.

## 4. Cross-identity reach (lead, not yet a finding)
The access matrix may show one endpoint reached under multiple identities. That is a *candidate*, not a
finding — confirm by proving one identity gets the *other's* data or a function it shouldn't (checks 2–3).

# How to test (tools)

- `vortex_cross_role` — the identity × endpoint matrix: your map of what to probe.
- `http_replay` / `http_replay_raw` — replay with auth stripped, with another identity's token, with a
  neighbour id, with a swapped method. Always baseline (original identity) vs probe, compare bodies.
- `vortex_where_value` — find where an object id/token appears elsewhere in the corpus (reuse → IDOR).
- Never a bare 200 — a login redirect or a generic error page is *not* access. Read the body.

# How to report

- Report each **proven** case: IDOR/BOLA (A reached B's object), BFLA (low identity ran a privileged
  function), or missing auth (anonymous got authenticated data) — with the two requests (baseline vs the
  cross-identity/stripped replay) and the distinct data returned, at the severity the reached object/
  function warrants (peer data = medium, admin/cross-tenant = high).
- A cross-identity *lead* with no proven impact is coverage, not a finding — record it as tested, clean.
- Systemic absence (no object-level checks anywhere on the host) is itself worth one host-level note.
