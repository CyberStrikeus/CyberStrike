---
name: session-lifecycle
category: session-management
description: WSTG 4.6 — audit how sessions are issued, hardened and torn down. Cookie flags (HttpOnly/Secure/SameSite), session id in the URL, fixation (id not rotated on login), logout/expiry that doesn't actually invalidate, and missing/weak anti-CSRF on state-changing requests. Mostly read Set-Cookie + walk the login→logout flow.
cwe_ids: [CWE-384, CWE-613, CWE-614, CWE-1004, CWE-352]
owasp_id: WSTG-SESS
applies_to:
  tech: []
  methods: []
  endpoint: [any]
  auth: any
  scope: host        # one session audit per host: its cookies + its login/logout lifecycle
---

# Session Management (WSTG 4.6)

A session is a bearer credential; these checks are about how well it is protected and whether it really
ends. Almost all of it is reading `Set-Cookie` across the host and replaying the login/logout flow — no
heavy injection, just verifying the controls a session needs.

# When this applies

Once per host that issues a session (any `Set-Cookie`, token cookie, or auth flow). Review the host's
cookies and walk its login → authenticated → logout lifecycle.

# 1. Cookie hardening

For every session/auth cookie (`Set-Cookie` across the corpus):
- **HttpOnly** — missing → the cookie is readable by JS (XSS → session theft).
- **Secure** — missing → sent over http, interceptable.
- **SameSite** — missing/`None` without Secure → CSRF exposure.
- Over-broad `Domain`/`Path`, or a session cookie with a long/`Expires` persistence.

# 2. Session id placement

- Session id / token in the **URL or path** (`;jsessionid=`, `?sid=`, token in query) — logged, leaked in
  `Referer`, shoulder-surfable. Finding on its own.

# 3. Session fixation

- Capture the session id **before** login and **after** a successful login. If it is the **same** (not
  rotated), an attacker who fixes a victim's pre-auth id hijacks the authenticated session. Rotation on
  privilege change is the control.

# 4. Logout & expiry actually invalidate

- After logout, **replay** an authenticated request with the old session cookie (`http_replay`). Still
  200 with data = logout didn't invalidate server-side (client-only logout). Same test after the idle/
  absolute timeout should pass if expiry is enforced.
- Reset/verification tokens: single-use and short-lived? (replay-after-use should fail.)

# 5. Anti-CSRF on state-changing requests

- For state-changing requests (POST/PUT/DELETE that aren't pure API+bearer-token), is there an anti-CSRF
  token, and is it **validated**? Replay the request with the CSRF token removed/altered (`http_replay`);
  if it still succeeds and the session rides on a cookie, it's CSRF-able. SameSite=Strict/Lax mitigates —
  note the combination. (Pure token-in-header APIs are not cookie-CSRF-able.)

# How to test (tools)

- `vortex_query` — pull every `Set-Cookie` and the auth flow's requests/responses.
- `http_replay` / `http_replay_raw` — replay post-logout with the old cookie, strip the CSRF token, compare
  pre/post-login session ids. Read headers/body; never a bare 200.

# How to report

- Report each **confirmed** issue with evidence: the `Set-Cookie` missing flags, the id-in-URL request, the
  unchanged pre/post-login id (fixation), the post-logout replay that still worked, or the CSRF replay that
  succeeded. Severity by exploitability (fixation / server-side-no-logout / CSRF on sensitive action =
  medium–high; a missing SameSite alone = low).
- A host whose cookies are hardened, id rotates, logout invalidates and CSRF is enforced is **clean** —
  record a host-level covered note with what was checked.
