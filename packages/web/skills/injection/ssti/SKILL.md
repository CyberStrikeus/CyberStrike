---
name: ssti-server-side-template-injection
category: input-validation
description: WSTG-INPV-18 — find inputs rendered into a server-side template and prove the engine evaluates them. Inject arithmetic/polyglot probes, confirm evaluation (not reflection), fingerprint the engine, then escalate per-engine toward command execution — carefully and non-destructively.
cwe_ids: [CWE-1336, CWE-94, CWE-95]
owasp_id: WSTG-INPV-18
applies_to:
  tech: []
  methods: []
  endpoint: [has_params, has_body]
  auth: any
  scope: endpoint
---

# Server-Side Template Injection (WSTG-INPV-18)

SSTI is when user input reaches a template engine as *template*, not *data* — so `{{7*7}}` comes back
`49`, not `{{7*7}}`. It is frequently RCE, but the test is disciplined: prove **evaluation** (distinct from
reflection), **fingerprint** the engine, then escalate only as far as needed to demonstrate impact —
without running destructive commands on a live target.

# When this applies

Any input that may be rendered into a server-side template: anything echoed back (names, subjects,
templated emails, error/greeting messages, search terms, filenames, custom-report fields, `name=`/
`template=`/`preview` params). Reflected XSS candidates are also SSTI candidates — test both.

# 1. Prove evaluation (not reflection)

- Inject a polyglot arithmetic probe that most engines evaluate but a plain reflection returns verbatim:
  `${7*7}` `{{7*7}}` `<%= 7*7 %>` `#{7*7}` `${{7*7}}` `{{7*'7'}}`.
- **Evaluation = the result** (`49`, or `7777777` for `7*'7'`) comes back; **reflection = the literal**
  `{{7*7}}` comes back (that's XSS territory, not SSTI). `inject_probe` class `ssti`, or `http_replay`.
- Blind: a malformed template token (`${`, `{{`) may throw a **template error** (template-error-signature)
  even with no reflected output — that too confirms the input hits the engine.

# 2. Fingerprint the engine

The escalation payload is engine-specific, so identify it with a disambiguating polyglot:
- `{{7*7}}`→49 but `${7*7}` literal → Jinja2/Twig (Python/PHP). `{{7*'7'}}`→`7777777` = Jinja2; →error = Twig.
- `${7*7}`→49 → Freemarker/Velocity (Java) or Thymeleaf. `<%= 7*7 %>`→49 → ERB (Ruby). `#{7*7}` → Ruby/Pug.
- Confirm with an engine-specific object probe (e.g. Jinja2 `{{config}}`, Freemarker `${product.class}`).

# 3. Escalate — carefully, non-destructively

- Read-only first: dump config/env/class internals to prove impact without side effects (Jinja2
  `{{config.items()}}`, Freemarker `${object.class...}`).
- Command execution only as a **benign, reversible proof** (e.g. `id` / `whoami` / a sleep for timing) —
  never a destructive command on a live engagement. The goal is to demonstrate, not to damage.

# How to test (tools)

- `inject_probe` (`ssti`) — sweep params with the arithmetic/polyglot set + evaluation detection.
- `http_replay` / `http_replay_raw` — confirm evaluation vs reflection, fingerprint, run the read-only
  escalation probe; baseline vs probe, read the body, watch for template errors.

# How to report

- Report **confirmed** SSTI with: the evaluated probe (`{{7*7}}`→`49`), the fingerprinted engine, and a
  read-only impact proof (config/class dump) or a benign command result — at the severity the reach
  warrants (code/command execution = critical/high).
- A param that reflects the literal (no evaluation) is **not** SSTI — hand it to the XSS angle and record
  SSTI covered/clean for that input, noting the engine if fingerprinted.
