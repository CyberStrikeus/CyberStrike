// Vortex signal CATEGORY → an endpoint-specific test directive for the owning specialist (#87).
//
// Generalises TechPlaybook (which only covers `technology`): a routed non-technology signal's value is
// `category:owner` and carries no ruleId, so the dispatch brief could only show the category NAME. This
// maps each category to "what to actually test on THIS endpoint", so every signal arrives actionable —
// not a label the specialist has to decode. Directives stay inside the owning class's own domain.
export namespace SignalPlaybook {
  const DIRECTIVES: Record<string, string> = {
    injection:
      "An injection signal fired here. Enumerate the FULL parameter set (query + body + path + headers) — do not stop at the captured params; pull hidden params from sibling / filter-options / column / template endpoints. Inject SQL / NoSQL / command / template / XXE payloads into EVERY parameter AND identifier fields (ids, column/table/view names, filter fragments). Confirm with a boolean/time-based differential or an error canary, never a bare 200.",
    "access-control":
      "This object/function was reached under 2+ identities — an IDOR / BOLA / BFLA candidate. Replay the SAME request AS each other credential (web_get_session_context lists them) and swap the object values across sessions. A 200 returning ANOTHER identity's data is the finding — compare response BODIES, not status codes. Also test the endpoint unauthenticated.",
    auth:
      "Authentication surface. Test weak/default credentials, brute-force + account lockout, password policy, MFA enforcement and bypass, and token manipulation (JWT: alg:none, weak-secret crack, RS256→HS256, expired/forged claims). Prefer authn_test for JWT-protected endpoints.",
    "auth-session":
      "Session management. Test session rotation on login, session fixation, logout + password-change invalidation, cookie flags (HttpOnly/Secure/SameSite), and token expiry/reuse (replay an old token after a fresh login).",
    misconfiguration:
      "Security misconfiguration. Check missing/weak security headers, exposed admin/debug/actuator endpoints, directory listing, verbose banners/config, default credentials, and dangerous HTTP methods (PUT/DELETE/TRACE).",
    "info-disclosure":
      "Information disclosure. Harvest the leaked data — internal paths/hosts, software versions, stack traces, secrets/tokens in responses or JS — and map the extra attack surface it reveals for follow-up.",
    "vulnerable-component":
      "A vulnerable / outdated component was observed. Confirm the exact version in use, then test the known CVE(s) for that component and version.",
    redirect:
      "Open redirect / client-side. Test redirect / return / next parameters for off-site redirection and any reflected client-side sinks (DOM XSS).",
  }

  export function directive(category: string): string | undefined {
    return DIRECTIVES[category]
  }
}
