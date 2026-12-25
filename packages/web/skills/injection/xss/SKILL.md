---
name: xss-cross-site-scripting
category: input-validation
description: WSTG 4.7 — test reflected, stored and DOM XSS. Inject a unique canary into every parameter, find where it lands (HTML body, attribute, JS, URL), and prove it breaks out of that exact context unencoded. Use the canary tracker for stored reflections across requests and hackbrowser to confirm DOM execution.
cwe_ids: [CWE-79, CWE-80, CWE-83]
owasp_id: WSTG-INPV-01
applies_to:
  tech: []
  methods: []
  endpoint: [has_params, has_body]   # XSS needs an input that can reach a response/sink
  auth: any
  scope: endpoint
---

# Cross-Site Scripting (WSTG 4.7)

XSS is not "does `<script>alert(1)</script>` fire" — it is **context**. The same input is safe in one place
and exploitable in another; the whole test is: *where does my input land, and can I break out of that exact
context unencoded?* You inject a unique canary, find it in the response, read the surrounding bytes, and
only then craft the payload the context actually requires. A reflected 200 that HTML-encodes your canary is
clean; the finding is a canary that comes back raw where markup, an attribute or a script can consume it.

# When this applies

Every endpoint with parameters or a body — any input that can reach a rendered response or a client-side
sink. Test each reflecting parameter independently.

# 1. Reflected XSS

- **Mark every parameter** with a unique canary (`inject_probe` class `xss-reflected`/`xss`, or
  `http_replay` with a token like `cs7t1q9`). Send it through each query/body/path/header input.
- **Find where it lands and in what context.** Search the response for the canary verbatim:
  - HTML body text → needs `<…>` to inject an element.
  - inside an attribute (`value="…"`) → needs `"` (or `'`) to break out, or an event handler.
  - inside `<script>` / a JS string → needs `'`/`"`/`` ` ``/`</script>` to break out.
  - in a URL/`href`/`src` → `javascript:` / event sinks.
- **Prove the breakout.** Resend with just the metacharacters that context needs (`<`, `>`, `"`, `'`) and
  confirm they come back **unencoded** in the same spot. Encoded (`&lt;`, `&quot;`) = held = clean. Raw = XSS.

# 2. Stored / persistent XSS

- Inject a canary into inputs that look persisted (profile fields, comments, names, filenames, anything an
  admin/other user later views). The engine mints/track canaries (`reflect` kind) and scans the corpus for a
  token rendering in a **different** transaction than it was sent — a cross-request reflection = stored.
- After injecting, revisit/`http_replay` the pages that display that data (and admin/list views) and look
  for the canary rendering raw. Stored XSS that fires in an admin context is high severity.

# 3. DOM XSS

- Reflection may never touch the server response — a client-side sink (`innerHTML`, `document.write`,
  `eval`, `location`, `setAttribute`) consuming a source (`location.hash`/`.search`, `postMessage`,
  `document.referrer`). Review the loaded JS for source→sink flows; the fragment (`#…`) never reaches the
  server, so only the browser proves it.
- Confirm by driving **hackbrowser** to a URL carrying the payload in the sink-feeding source and observing
  execution (dialog/DOM mutation) — a server-side replay cannot see DOM XSS.

# How to test (tools)

- `inject_probe` (`xss-reflected`, `xss`) — sweep params with canaries + context classification.
- `http_replay` / `http_replay_raw` — baseline vs probe, read the surrounding bytes, craft the context
  breakout, confirm raw reflection. Never conclude from a bare 200.
- canary tracker / `vortex_where_value` — find a token reflected in another transaction (stored).
- hackbrowser (`navigate`/`evaluate_js`) — the only way to confirm DOM XSS / actual execution.

# How to report

- Report each **proven** case with the context and the breakout request: reflected (raw in body/attr/JS),
  stored (persists + renders raw elsewhere, esp. admin), or DOM (sink execution in the browser). Severity by
  context + persistence + who views it (stored-in-admin > reflected-self).
- A canary that reflects but is correctly encoded for its context is **clean** — record it as covered, not a
  finding. Note the context so a later input into the same sink is not re-tested from scratch.
