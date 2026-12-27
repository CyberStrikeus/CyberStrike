---
name: authentication-flows
category: authentication
description: WSTG 4.4 — test the authentication flows themselves: JWT flaws (alg:none, no expiry, weak/leaked secret), credentials over cleartext, secrets in URLs, password-reset token predictability/reuse/host-header poisoning, account enumeration on login/register/reset, and MFA bypass. Flow logic, not a single injected payload.
cwe_ids: [CWE-287, CWE-640, CWE-304, CWE-294, CWE-522]
owasp_id: WSTG-ATHN
applies_to:
  tech: []
  methods: []
  endpoint: [has_body, is_api]
  auth: any
  scope: endpoint
  path_hints: [login, signin, sign-in, auth, oauth, token, sso, register, signup, password, reset, forgot, verify, activate, confirm, mfa, otp, 2fa, session, logout]
---

# Authentication Flows (WSTG 4.4)

Authentication bugs live in the *flow*, not in one request: a token you can forge, a reset link you can
predict or replay, an enumeration oracle that tells you which accounts exist, an MFA step you can skip.
You test by walking each flow with the captured requests and asking what a control *should* stop.

# When this applies

The login, token, SSO, registration, verification, password-reset, MFA and logout endpoints (matched by
path). JWT checks also apply to any token you see elsewhere in the corpus.

# 1. JWT / token flaws

For every JWT (`eyJ…`) in the corpus:
- **alg:none** — re-sign the token with `"alg":"none"` and an empty signature; if the server accepts it,
  auth is forgeable. Also try `HS256` signed with the public key when the server expects `RS256` (key
  confusion).
- **No/!long expiry** — decode the payload; missing/absent `exp`, or a very long one, = a stolen token
  never dies.
- **Weak secret** — if `HS256`, the secret may be crackable offline (note the token; don't brute online).
- **Leak** — a JWT in a URL, a response body, or a log is disclosure (feeds the info-gathering pass too).
Replay a tampered token against an authed endpoint (`http_replay`) and confirm it is accepted.

# 2. Credential handling

- Credentials or tokens sent over **cleartext** (http://) or in the **URL/query** (logged everywhere).
- Basic auth over non-TLS. `remember-me`/persistent tokens that don't rotate or expire.

# 3. Password reset & registration

- **Reset token** — is it predictable (sequential/timestamp), reusable after use, or long-lived? Request a
  reset, capture the token, try replaying it / an adjacent one.
- **Host-header poisoning** — send the reset request with a spoofed `Host`/`X-Forwarded-Host`; if the reset
  link in the email/response uses it, the token can be sent to an attacker host.
- **Account enumeration** — do login / register / reset give a *different* response (text, status, timing)
  for a valid vs invalid account? That's an enumeration oracle.

# 4. MFA & step-up

- Can the MFA step be **skipped** (go straight to the post-MFA endpoint with the half-authed session)?
- Is the OTP **brute-forceable** (no rate limit / no attempt lock)? Is it **reusable** or long-lived?

# How to test (tools)

- `http_replay` / `http_replay_raw` — tamper JWTs, replay reset tokens, spoof `Host`, re-order flow steps,
  diff valid-vs-invalid-account responses (status/length/timing).
- `vortex_where_value` — find a token/secret reflected elsewhere (leak/reuse).
- `oob_generate`/`oob_check` — host-header poisoning where the link is fetched out-of-band.

# How to report

- Report each **proven** flaw with the flow evidence: forged/accepted token (alg:none, key-confusion),
  predictable/replayable reset token, host-header-poisoned reset, enumeration oracle, skippable/brute MFA.
  Severity by what it grants (full account takeover = critical/high; enumeration = low/medium).
- A flow where every control held (token rejected, reset single-use + host-locked, uniform responses,
  MFA enforced) is **clean** — record covered with what was tried.
