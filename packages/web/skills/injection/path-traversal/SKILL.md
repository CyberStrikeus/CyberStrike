---
name: path-traversal-lfi
category: input-validation
description: WSTG-ATHZ-01 / INPV — find parameters that name a file or path and make the app read outside its intended directory. Inject traversal sequences with encoding bypasses to reach known files (/etc/passwd, web.config, app source), and look for LFI→RCE wrappers/log poisoning.
cwe_ids: [CWE-22, CWE-23, CWE-98, CWE-73]
owasp_id: WSTG-ATHZ
applies_to:
  tech: []
  methods: []
  endpoint: [has_params, has_body]
  auth: any
  scope: endpoint
---

# Path Traversal / Local File Inclusion (WSTG)

A parameter that names a file (`file=`, `path`, `template`, `include`, `page`, `doc`, `download`, `img`,
`lang`, `view`) and is used to open/read/include it. The test: can you escape the intended directory with
`../` (and its many encodings) and read a file you shouldn't — or, worse, get the app to *execute* what it
includes.

# When this applies

Any param/body field that looks like a filename, path, or include target — downloaders, image/preview/
report renderers, language/theme selectors, template loaders.

# 1. Confirm traversal

- Inject `../` chains toward a known file and confirm its content comes back:
  - `*nix`: `../../../../etc/passwd`, `/etc/hostname`. Windows: `..\..\..\windows\win.ini`, `web.config`.
  - App-relative: read the app's own source/config (`../config`, `web.config`, `.env`, `application.yml`).
- Baseline (the normal value) vs probe (`http_replay`): a passwd/ini/source body, a different length, or a
  file-not-found that *changes with depth* confirms the param reaches the filesystem.

# 2. Encoding & filter bypasses (try before concluding clean)

- URL-encode (`%2e%2e%2f`), double-encode (`%252e`), overlong UTF-8, mixed `..\/`, `....//` (collapses to
  `../` after a naive strip), leading absolute path (`/etc/passwd`), null byte (`%00`) on old stacks,
  and a prefix the filter expects (`/expected/dir/../../../etc/passwd`).

# 3. LFI → escalation (where the include executes)

- If the param is an *include* (not just a read) and the stack is PHP, try wrappers: `php://filter/
  convert.base64-encode/resource=` to exfil source, `data://`/`expect://` and log poisoning for RCE.
- Reaching source/config is itself high impact (feeds the config-deployment + info-gathering angles).

# How to test (tools)

- `inject_probe` (`path-traversal`) — sweep file-ish params with the traversal + encoding set.
- `http_replay` / `http_replay_raw` — baseline vs probe, vary depth, apply the bypass set, read the body
  to confirm a real file (not a soft-404/error page).

# How to report

- Report **confirmed** traversal with the request and the out-of-scope file content returned (or the
  depth-dependent behaviour proving filesystem reach); LFI-with-execution or source/secret disclosure =
  high/critical, a limited read = medium.
- A param that stays sandboxed (every traversal + bypass held) is **clean** — record covered with the
  payloads/bypasses tried.
