---
name: tech-nginx
description: "nginx fingerprinted — alias/off-by-slash path traversal, merge_slashes normalization bypass, misconfigured location/proxy_pass (SSRF), status/config exposure, and version CVEs"
category: config-deployment
version: "1.0.0"
author: cyberstrike
tags: [nginx, reverse-proxy, config-deployment, info-disclosure, traversal]
tech_stack: [nginx]
cwe_ids: [CWE-22, CWE-200, CWE-284, CWE-918, CWE-548]
chains_with: [wstg-config-deploy, wstg-input-validation]
# applies_to — host/root-level nginx checks → one unit per nginx host.
applies_to:
  tech: [nginx]
  methods: []
  endpoint: [any]
  auth: any
  scope: host
---

# nginx Testing

## When this applies
You determine this from the captured traffic (`web_get_session_context` / `vortex_query`): the host
responds with `Server: nginx` / `Server: nginx/1.25.3`, the default nginx 404/403 error body, or
`openresty`. nginx is almost always a reverse proxy — most findings are **misconfiguration**, so the
exact directives matter more than the version.

## What to check
- [ ] Version & build recorded (header / error page)
- [ ] Alias / off-by-slash path traversal on prefix `location` blocks
- [ ] merge_slashes-off normalization bypass to reach protected/proxied paths
- [ ] Status / stub_status and config/source exposure
- [ ] proxy_pass SSRF / request smuggling via user-controlled path
- [ ] Version-gated CVEs

## 1. Version & fingerprint
`http_replay` the captured request; read `Server`. Force a 404 to see if the default nginx error page
leaks the exact version. Tool: `infra-security nginx_version_detect`.

## 2. Alias traversal / off-by-slash (the classic nginx LFI)
When a prefix `location` lacks a trailing slash but its `alias` has one, the remainder is appended raw,
enabling traversal *outside* the intended dir:
- Pattern: `location /img { alias /var/www/images/; }` → `GET /img../` resolves to `/var/www/` → read
  `/img../etc/passwd`-style paths (web-relative).
- Probe with `http_replay`: for each top-level prefix seen in traffic (`/img`, `/static`, `/assets`),
  request `<prefix>../` and `<prefix>../<known-file>`; a 200 reaching a parent directory = traversal.
- Tools: `infra-security nginx_alias_traversal`, `nginx_off_by_slash`.

## 3. merge_slashes normalization bypass
With `merge_slashes off` (or inconsistent upstream normalization), duplicate/dot slashes can bypass
location-based access rules or reach a proxied backend path:
- Try `//admin`, `/./admin`, `/%2e/admin`, `/app//..;/admin` against a path that is 403/401 to the plain form.
- A `200`/different response under a slash-variant = normalization/access-control bypass.
- Tool: `infra-security nginx_merge_slashes`.

## 4. Status & config/source exposure
- `GET /nginx_status`, `/status`, `/stub_status`, `/basic_status` → stub_status metrics unauth.
- Config/source leak behind a misrouted `location` (e.g. `/.`-prefixed, backup extensions) — `nginx_config_leak`, `nginx_status_exposure`.

## 5. proxy_pass SSRF / smuggling
When `proxy_pass` embeds a user-controlled path/host (common in `/api` gateways), test for SSRF
(redirect the upstream) and request smuggling (CL.TE/TE.CL if nginx fronts a differing backend). Surface
as leads; confirm SSRF with an out-of-band callback (oob tools), never a blind internal fetch claim.

## 6. Version CVEs (gate on step 1)
- DNS resolver off-by-one **CVE-2021-23017** (nginx < 1.21.0 with `resolver`) — detection only; do not fire the overflow autonomously.
- 0-length-header / range handling issues by branch — flag the version as a lead.

## Tooling
`infra-security nginx_*` (`nginx_version_detect`, `nginx_alias_traversal`, `nginx_off_by_slash`,
`nginx_merge_slashes`, `nginx_status_exposure`, `nginx_config_leak`) + `http_replay`/`http_replay_raw`.
Always baseline-vs-probe; never conclude from a bare 200.

## How to report
- One finding per distinct misconfiguration (alias traversal, merge_slashes bypass, status exposure),
  with the offending path + the differential — never one row per probed prefix.
- Absence/hardening gaps are findings when the control should exist.
- Version-gated CVE → report the confirmed precondition (version + feature reachable); exploit step manual.

## References
- OWASP WSTG 4.2 — Configuration & Deployment Management.
- nginx alias/off-by-slash & merge_slashes bypass research (Orange Tsai, "Breaking Parser Logic").
