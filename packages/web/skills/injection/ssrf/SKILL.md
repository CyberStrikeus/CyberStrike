---
name: ssrf-server-side-request-forgery
category: input-validation
description: WSTG-INPV-19 — find parameters the server dereferences as a URL/host and make it fetch somewhere it shouldn't. Mint an OOB canary and confirm blind SSRF by callback; probe internal targets (cloud metadata, localhost, internal IPs) and read the response for in-band SSRF. Chains with any leaked internal host.
cwe_ids: [CWE-918]
owasp_id: WSTG-INPV-19
applies_to:
  tech: []
  methods: []
  endpoint: [has_params, has_body, is_api]   # a param/body/API field the server may dereference
  auth: any
  scope: endpoint
---

# Server-Side Request Forgery (WSTG-INPV-19)

SSRF is the server making a request *you* chose. The test is two questions: **does this parameter get
dereferenced server-side**, and **where can I point it** — an out-of-band host I control (proves it), or an
internal target it shouldn't reach (cloud metadata, admin, localhost). It is the payoff for an internal
host leaked by the info-gathering pass, and it turns a "medium" into internal RCE when it hits a metadata
service.

# When this applies

Any endpoint with a parameter, body field, or API input that could carry a URL/host/path the server then
fetches: `url=`, `uri`, `callback`, `webhook`, `image`/`avatar`/`fetch`/`proxy`/`redirect`/`next`,
`dest`, `feed`, `xml`/`import` endpoints, PDF/SVG/thumbnail generators, link-preview/unfurl features.

# 1. Identify dereferenced inputs

Across the corpus, flag params whose value is (or could be) a URL/host/path, and features that fetch
server-side (webhooks, imports, previews, image proxies, SSO/OIDC discovery). A value that is already a URL
is the strongest candidate.

# 2. Blind SSRF — prove it with an out-of-band canary

- `oob_generate` → a unique callback URL/host you control.
- `http_replay` that value into each candidate param (full `http://<oob>/<token>`, and host-only variants).
- `oob_check` for a hit: a DNS/HTTP callback from the **server's** egress = SSRF confirmed, even with no
  visible response change. Note the source IP/UA — it reveals the internal egress.

# 3. In-band SSRF — point it at something internal and read the answer

If the response reflects the fetched content (or errors differently), probe internal targets and diff:
- **Cloud metadata** — `http://169.254.169.254/latest/meta-data/` (AWS), `metadata.google.internal`
  (GCP, needs `Metadata-Flavor: Google`), Azure IMDS. A credential/metadata body = critical.
- **Localhost / internal** — `http://127.0.0.1:<port>/`, `http://localhost/`, internal IPs and hostnames
  **seen in the info-gathering leak**, common internal ports (admin panels, Redis, Elasticsearch).
- Compare a valid-but-external URL (baseline) vs the internal target: different status/length/timing =
  the server reached it.

# 4. Bypasses to try before calling it clean

Blocklists are common and weak: alternate IP encodings (decimal/octal/hex, `0`, `[::]`, `127.0.0.1.nip.io`),
redirects (your OOB 302→internal), `@`-userinfo tricks, scheme swaps (`gopher:`/`file:`/`dict:` where the
client allows), DNS rebinding. Try these before concluding a param is safe.

# How to test (tools)

- `oob_generate` / `oob_check` — the only way to prove blind SSRF (no response change).
- `http_replay` / `http_replay_raw` — inject the OOB/internal URL per param, baseline vs probe, read status/
  body/timing. Never a bare 200 — a generic error is not a fetch.
- `vortex_where_value` — pull internal hosts the info-gathering pass leaked; those are your in-band targets.

# How to report

- Report **confirmed** SSRF: blind (OOB callback from the server, with the injected param + callback
  evidence) or in-band (internal/metadata content returned). Severity by reach — metadata/credentials or
  internal RCE = critical/high; a callback with no internal reach = medium.
- A param that is fetched but is strictly allow-listed (every bypass held) is **clean** — record it covered
  with the bypasses tried, so it isn't re-probed from scratch.
