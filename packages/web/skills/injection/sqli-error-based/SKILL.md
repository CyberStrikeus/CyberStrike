---
name: sqli-error-based
description: "Error-based SQL injection — inject error-canary payloads into every parameter, confirm via DB error signatures + baseline differential, identify the engine, then escalate to boolean/time/union"
category: input-validation
version: "1.0.0"
author: cyberstrike
tags: [sqli, injection, database, owasp-wstg-inpv-05]
tech_stack: []
cwe_ids: [CWE-89]
chains_with: [wstg-input-validation, wstg-authentication, llm-security]
# applies_to — deterministic coverage-floor gate (floor-builder reads this, not the prose). DB-agnostic;
# fires on any endpoint that carries user-controlled input. Per-endpoint scope.
applies_to:
  tech: []                       # any stack — SQLi is not tied to a server fingerprint
  methods: []                    # any method
  endpoint: [has_params, has_body, has_id]   # OR: query params, a body, or an id/object segment
  auth: any
  scope: endpoint
---

# Error-Based SQL Injection

## When this applies
You determine this from the captured traffic (`web_get_session_context` / `vortex_query`): the endpoint
takes user-controlled input — query parameters, a request body (form/JSON), path segments (`/users/5`),
or injectable headers. Stack-independent: any backend that builds SQL from input is in scope.

## What to check
- [ ] The FULL parameter set enumerated (not just the ones in the captured request)
- [ ] Error-canary differential established per parameter (baseline vs tampered)
- [ ] DB engine identified from the error signature
- [ ] Escalation attempted on each confirmed point (boolean → time → union)
- [ ] Identifier/second-order surfaces checked (column/table/order-by, saved-view/query-template ids)

## 1. Enumerate the full parameter set first
The captured request often carries only a subset. Before fuzzing:
- Pull sibling requests to the same endpoint and diff their parameters.
- Mine schema from any `filter-options` / `columns` / `saved-view` / `query-template` endpoints seen.
- Include path segments and injectable headers (e.g. `X-Forwarded-For` reaching a logging query).
Every discovered parameter is a candidate — fuzz them all, not only the obvious `id`.

## 2. Error-canary probe (the fast confirm)
For each parameter, `http_replay` (compare mode: baseline vs payload) injecting: `'`, `"`, `\`, `')`, `"))`,
and a balanced control (`'||'`, `' -- `). Inspect the response for DB error signatures that appear on the
**payload but NOT the baseline**:
- **MySQL/MariaDB:** `You have an error in your SQL syntax`, `mysql_fetch`, `valid MySQL result`, `Warning: mysqli`
- **PostgreSQL:** `PostgreSQL.*ERROR`, `PG::`, `unterminated quoted string`, `syntax error at or near`
- **MSSQL:** `Unclosed quotation mark`, `Incorrect syntax near`, `SQLSTATE`, `System.Data.SqlClient`
- **Oracle:** `ORA-[0-9]{4,}`, `quoted string not properly terminated`, `SQL command not properly ended`
- **SQLite:** `SQLite3?::`, `unrecognized token`, `near "..."`: syntax error
A signature present only under the payload = confirmed error-based SQLi. A `500`/`error` with no SQL text
is a weaker lead — keep it but confirm with step 4 before reporting.

## 3. Identify the DB engine
The signature class above routes the escalation (e.g. `WAITFOR DELAY` is MSSQL, `pg_sleep` is PostgreSQL,
`SLEEP()`/`BENCHMARK()` is MySQL, `dbms_pipe.receive_message` is Oracle).

## 4. Escalate to confirm impact (read-only)
- **Boolean:** `' AND 1=1-- ` vs `' AND 1=2-- ` → a response differential (length/content) proves injection even without an error.
- **Time:** engine-specific sleep (`SLEEP(5)`, `pg_sleep(5)`, `WAITFOR DELAY '0:0:5'`) → confirm with `http_replay`'s time-based differential (payload timing vs baseline), not a wall clock.
- **Union:** find the column count (`ORDER BY n` until error), then `UNION SELECT` to pull version/current_user.
- **DO NOT run destructive proof** (`DROP`, `DELETE`, `INTO OUTFILE`, `xp_cmdshell`, stacked writes). Confirm read-only, then report; note that write/RCE escalation is possible and should be validated manually.

## 5. Identifier & second-order surfaces
Injection is not only in values:
- `ORDER BY` / `GROUP BY` / column-name parameters (often an allow-list bug → unvalidated identifier).
- `query_template_id` / saved-view / report-definition ids that get interpolated server-side.
- Stored input that reaches SQL on a later request (second-order) — inject on write, observe on read.

## Tooling
- `inject_probe` — structured injection across discovered points.
- `http_replay` / `http_replay_raw` — error-canary, boolean/time differential, encoding pipelines (url/double-url/unicode) for WAF evasion, compare/sweep.
- NEVER shell out to `sqlmap`/`curl`/python — there is no shell; the engine covers the mutations.

## How to report
- **One finding per confirmed injectable parameter**; if several parameters on one endpoint share a single root cause, report ONCE with the parameter list.
- Include the payload, the error snippet (or the boolean/time differential), the DB engine, and the baseline-vs-payload evidence.
- State the confirmed class (error/boolean/time/union) and that destructive/RCE escalation was NOT run (surfaced for manual validation).

## References
- OWASP WSTG 4.2 — 4.7.x Input Validation, INPV-05 Testing for SQL Injection.
- CWE-89.
