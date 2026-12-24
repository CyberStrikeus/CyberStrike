---
name: sensitive-data-exposure
category: info-gathering
description: WSTG 4.1 — review the host's whole captured corpus and probe its metafiles/common paths for leaked sensitive data: internal IPs, emails, secrets/keys in URLs, DB connection strings, stack traces + framework versions, source maps, phpinfo, WSDL, and cloud metadata. Confirm each leak and rank by what it exposes.
cwe_ids: [CWE-200, CWE-215, CWE-540, CWE-615]
owasp_id: WSTG-INFO
applies_to:
  tech: []
  methods: []
  endpoint: [any]
  auth: any
  scope: host        # one disclosure pass per host — review all its responses + probe host-level paths
---

# Sensitive Data Exposure / Information Disclosure (WSTG 4.1)

Servers leak. Not through a crafted attack but through what they *already* say: an internal IP in a
header, a stack trace on a 500, a `.map` file that reconstructs the source, a connection string in a
comment. None of it is a 200-vs-403 question — it is **reading what the host hands you** across the whole
corpus, plus fetching the handful of files it shouldn't serve. Cheap, high-signal, and the groundwork for
every other specialist (a leaked internal host feeds SSRF; a framework version gates a CVE).

# When this applies

Once per host. You have the full captured traffic for it; your job is to comb it for disclosure and then
probe the small set of sensitive paths a scanner-free review would check.

# 1. Passive review — read the corpus the host already produced

`vortex_query` the host's responses (bodies + headers) and look for:
- **Internal/private IPs** (`10.`, `192.168.`, `172.16–31.`, link-local) in headers or bodies.
- **Secrets in URLs / bodies** — tokens, API keys, `password=`, signed URLs, JWTs (`eyJ…`), basic-auth
  creds; a secret in a URL is also logged everywhere downstream.
- **DB connection strings / credentials** in comments, error pages, config echoes.
- **Stack traces & framework/version banners** (`Server`, `X-Powered-By`, `X-AspNet-Version`, verbose 500s)
  — low on their own, but each version gates a CVE lookup for the config-deployment specialist.
- **Emails / PII** in error messages or debug output.
- **Cloud metadata** reflected in a response (`169.254.169.254`, `metadata.google.internal` content) —
  critical: usually means an SSRF already reached the metadata service.

# 2. Active probe — the files a host shouldn't serve

`http_replay` a short, targeted list against the host root (and any app base path you saw) — confirm by
reading the body, never a bare 200 (many apps return a 200 soft-404):
- `robots.txt`, `sitemap.xml` — not a vuln, but they enumerate paths the specialists should then cover.
- **Source maps** — for each loaded `*.js`, try `<same>.map`; a real map reconstructs server-side source.
- `.git/config`, `.git/HEAD`, `.env`, `.DS_Store`, `*.bak`/`*.old`/`*~` of seen files — VCS/config/backup leak.
- `phpinfo.php` / `info.php`, `/server-status`, `/server-info` — environment + internal disclosure.
- API descriptors: `*.wsdl`, `swagger.json`/`openapi.json`, `/actuator/*` — expand the attack surface.

# How to test (tools)

- `vortex_query` — pull the host's response bodies/headers for the passive review.
- `http_replay` / `http_replay_raw` — fetch each candidate path; diff against a known 404 so a soft-404
  200 isn't mistaken for a hit. Read the body to confirm it is the real artifact (a git index, a source
  map, a phpinfo page), not a framework error page.
- Feed confirmed artifacts forward: a leaked version → note for config-deployment (CVE); a leaked internal
  host/endpoint → note for the SSRF/authorization angle.

# How to report

- Report each **confirmed** leak at the severity of what it exposes: secrets / DB strings / cloud metadata
  / full source via map = high–critical; internal IPs, emails, verbose versions = low/info.
- A version banner alone is low but still recorded — it is the input to a CVE check, so it is coverage, not
  noise. Record `robots.txt`/`sitemap` as coverage (path inventory), not a finding.
- If the host is clean, record an honest host-level note of what you reviewed and probed.
