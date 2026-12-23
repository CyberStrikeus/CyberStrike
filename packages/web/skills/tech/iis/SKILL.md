---
name: tech-iis-aspnet
description: "Microsoft IIS / ASP.NET fingerprinted — short-name (8.3) enumeration, web.config & source disclosure, ASP.NET debug/trace leakage, HTTP-verb auth bypass, and IIS-specific CVEs"
category: config-deployment
version: "1.0.0"
author: cyberstrike
tags: [iis, aspnet, dotnet, windows, config-deployment, info-disclosure]
tech_stack: [iis, microsoft-iis, aspnet, asp.net, dotnet, windows-server]
cwe_ids: [CWE-16, CWE-22, CWE-200, CWE-215, CWE-219, CWE-288, CWE-538, CWE-548]
chains_with: [wstg-config-deploy, wstg-authorization, wstg-input-validation]
# applies_to — MACHINE-READABLE applicability for the deterministic coverage floor (the floor-builder
# reads THIS, not the prose "When this applies"). A (skill, endpoint) pair enters the floor only when
# EVERY gate below passes. Absent gate = "any". See the schema spec in issue #94.
applies_to:
  tech: [iis, microsoft-iis, aspnet, dotnet]   # host stack fingerprint; absent = any stack
  methods: []                                   # [] / absent = any method
  endpoint: [any]                               # OR among listed shapes; [any]/absent = all endpoints
  auth: any                                     # any | authenticated | anonymous
  scope: host                                   # host | endpoint — IIS checks are host/root-level → run ONCE per host
---

# Microsoft IIS / ASP.NET Testing

## When this applies
You determine this yourself by inspecting the captured traffic (`web_get_session_context` /
`vortex_query` over the index) — nothing is pushed to you. The target (or a specific host/path) is
served by Microsoft IIS when the observed responses show any of:
- `Server: Microsoft-IIS/10.0` (or /8.5, /7.5, /6.0) response header.
- `X-Powered-By: ASP.NET`, `X-AspNet-Version: 4.0.30319`, `X-AspNetMvc-Version: 5.2`.
- Extensions/handlers in captured traffic: `.aspx`, `.asmx`, `.ashx`, `.axd`, `.svc`.
- `WWW-Authenticate: NTLM` / `Negotiate` on a 401, or `Set-Cookie: ASP.NET_SessionId=` / `.ASPXAUTH`.

The IIS **major version maps to a different risk surface** — record it first (step 1); it decides which of the checks below are worth running (e.g. WebDAV RCE is IIS 6.0, HTTP.sys is 7.5–8.5).

## What to check
- [ ] Exact IIS + ASP.NET version recorded (header leak or error page)
- [ ] Short-name (8.3 / tilde) enumeration of hidden files & dirs
- [ ] `web.config` and server-side source disclosure (direct, ADS `::$DATA`, encoding)
- [ ] ASP.NET debug / trace / diagnostic endpoints (`trace.axd`, `elmah.axd`, `debug=true`, verbose stack traces)
- [ ] HTTP-verb / method tampering auth bypass on protected paths
- [ ] IIS/ASP.NET version-specific CVEs (WebDAV, HTTP.sys, padding-oracle, deserialization)
- [ ] Security headers / hardening gaps surfaced by the platform (absence checks)

---

## 1. Version & fingerprint (always, non-destructive)
Pull the `Server` / `X-AspNet-Version` / `X-Powered-By` from a captured response, and force an error to leak more:
- `http_replay` the captured request; read `Server`, `X-AspNet-Version`, `X-AspNetMvc-Version`.
- Request a non-existent `.aspx` to get the ASP.NET error page — its footer often prints the exact .NET + ASP.NET build, and a `Version Information:` line.
- Tool: `infra-security iis_version_detect` for a consolidated fingerprint.

Record the version as intel — later steps gate on it.

## 2. Short-name (8.3 / tilde) enumeration
IIS keeps DOS 8.3 short names; a differential between an existing vs non-existing short name leaks file/dir names under the webroot (hidden admin dirs, backups, source).
- Mechanism: a request to a path containing `~1` returns a different status/error for an existing vs non-existing prefix (`404` vs `400`, or a timing/length differential), letting you brute the first 6 chars + extension.
- Drive it with the dedicated tool: `infra-security iis_tilde_enum` (handles the charset walk + confirmation).
- Manual confirmation via `http_replay`:
  - baseline: `GET /` → note status.
  - probe: `GET /a*~1*/.aspx` vs `GET /zzzzz*~1*/.aspx` — a status/length delta between a plausible and an implausible prefix is the tell (a short name exists).
- Found short names → feed back as new paths to fetch/test (they often reveal `/admin~1`, `/backup~1.zip`, `/web~1.con` → web.config).

## 3. web.config & server-side source disclosure
`web.config` leaks connection strings, machineKey (→ ViewState forgery/RCE), app settings.
- Direct: `http_replay GET /web.config` (and `/web.config.bak`, `/web.config.old`, `/App_Data/`). A 200 with XML is a finding.
- NTFS Alternate Data Stream source disclosure: `GET /default.aspx::$DATA` can return the raw server-side source instead of executing it (classic IIS). Try on any `.aspx`/`.asmx`.
- Encoding / handler-mapping tricks on older IIS: trailing `::$INDEX_ALLOCATION`, `%u`-codepage, double-encoding — try when a path is 403/404 but should exist.
- Tool: `infra-security iis_webconfig_leak`.
- Source-map / bundle leakage is covered by the webpack/sourcemaps skill — chain to it if `.js.map` is present.

## 4. ASP.NET debug / trace / diagnostics
- `trace.axd` at the app root (and per-page `?Trace=true`) can dump requests, cookies, session, server variables.
- `elmah.axd` (error-logging module) often exposes a full error log unauthenticated — try `/elmah.axd`, `/errors/elmah.axd`.
- `Debug=true` in a request / `DEBUG` verb → the server may honour debug mode (verbose compiler errors with source paths).
- Verbose exceptions: send malformed input (bad `__VIEWSTATE`, type-mismatched query value) and read the yellow-screen-of-death for stack traces, physical paths (`C:\inetpub\...`), and framework versions.
- Tool: `infra-security iis_aspnet_debug`.

## 5. HTTP-verb / method auth bypass
IIS authorization rules are sometimes bound to specific verbs; an unlisted verb can bypass them.
- On a path that returns `401`/`403` to `GET`, replay with `HEAD`, `OPTIONS`, `POST`, or an arbitrary verb (`FOO`) via `http_replay` set-method and compare: a `200`/data response under a different verb = broken access control.
- `X-HTTP-Method-Override` / `X-Method-Override` headers may re-introduce the blocked verb.
- Legacy traversal on very old IIS: `%c0%af`, `..%255c` (double-encoded `\`). Try only when the stack looks old (IIS 5/6).
- Tool: `infra-security iis_auth_bypass`.

## 6. Version-specific CVEs (confirm safely; do NOT fire destructive RCE autonomously)
Gate on the version from step 1:
- **IIS 6.0** → CVE-2017-7269 (WebDAV `ScStoragePathFromUrl` buffer overflow via a long `PROPFIND` `If:` header → RCE). Detect WebDAV (`OPTIONS` → `DAV` header, `PROPFIND` allowed); flag as a high lead — do not send the overflow payload autonomously.
- **IIS 7.5 / 8.0 / 8.5 (Windows 2008R2–2012R2)** → CVE-2015-1635 / MS15-034 (HTTP.sys `Range` integer overflow). Detect with a benign `Range: bytes=0-18446744073709551615` → a `416`/`Requested Range Not Satisfiable` vs a crash/`500` differential indicates vulnerability. Benign probe only.
- **ASP.NET** → padding-oracle (MS10-070) on `WebResource.axd`/`ScriptResource.axd` with a tampered `d` parameter; ViewState deserialization RCE when `machineKey` is known/leaked (ties to step 3) or `enableViewStateMac` is off.

---

## Tooling summary
Primary deterministic tools (prefer these; they encode the exact technique):
`iis_version_detect`, `iis_tilde_enum`, `iis_webconfig_leak`, `iis_aspnet_debug`, `iis_auth_bypass` (infra-security MCP).
Everything else is `http_replay` / `http_replay_raw` against captured or inferred paths — always compare a baseline vs the probe, never conclude from a bare `200`.

## How to report
- **One finding per distinct weakness**, not one per URL. If short-name enumeration yields 20 names, that is ONE "IIS short-name disclosure" finding with the enumerated list as evidence — never 20 rows.
- **Absence checks are findings** when the control should exist: e.g. `trace.axd`/`elmah.axd` reachable, `web.config` served, debug mode on, or missing hardening the platform should set.
- For a version-gated CVE, report the **confirmed precondition** (version + WebDAV/HTTP.sys reachable) as the finding and mark the exploit step "confirm manually" — do not claim RCE without a safe proof.
- Include the exact request (method/path/headers) + the differential that proved it (status/length/timing vs baseline).

## References
- OWASP WSTG 4.2 — Configuration & Deployment Management (4.2), Info Gathering (4.1), Authorization (4.5).
- Microsoft-IIS short-name scanner technique (soroush.secproject.com).
- MS15-034 / CVE-2015-1635; CVE-2017-7269; MS10-070 ASP.NET padding oracle.
