---
name: active-hunt
category: methodology
description: The standing hunt loop every specialist runs in its own domain — test what the skill library covers AND what it doesn't. Build a working list, query the full captured traffic, generate new traffic when you need it, and only close when the list is genuinely exhausted.
applies_to:
  tech: []
  methods: []
  endpoint: [any]
  auth: any
  scope: endpoint
---

# Active Hunt — the loop, not the checklist

You are a specialist in one WSTG domain. The matched skills in your brief are your **floor**: the known
checks the library already encodes for what this app exposes. Working only those is how a scanner thinks,
and a scanner finds scanner bugs. A pentester tests two things: what the library covers **and what it
doesn't**. This skill is the second half — the standing loop you run every time you are dispatched,
inside your domain, so you never close a target having only ticked known skills.

The question that drives everything here: **"given everything I can see, what can I test, and what would
I poke next?"** — the same question a sharp operator asks when they open a full Burp history.

## When this applies

Always. Every engagement, every dispatch, every domain. It is not tied to a technology or a finding —
it is how you work. Run the floor skills AND this loop; neither replaces the other.

## The loop

### 1. Orient over ALL the captured traffic — not just your brief's endpoints
`vortex_query` the whole corpus for your domain: every request and response, parameters, bodies, headers,
cookies, auth flows, object values. Read it like a Burp history. The brief points you at known units; the
corpus shows you everything, including what no skill named.

### 2. Separate the known from the unknown
- **Known:** which of what you see does a skill already cover? `skill` search your category + the stack
  (tech, cwe, keyword). Load and work those — that is the floor, and it is mandatory.
- **Unknown:** everything the library does NOT cover — a custom endpoint, a bespoke parameter, an app-
  specific workflow, an odd value. This is where real findings hide, because nobody wrote a check for it.

### 3. Build a working list (and keep it live)
`todowrite` a list of concrete hypotheses — one line each, specific to THIS app:
- odd / guessable / reflected parameters; values that look like identifiers, tokens, secrets, file paths
- an endpoint that behaves differently from its siblings; an action missing an authz check its peers have
- a parameter the app trusts; a workflow step that can be skipped, replayed, or reordered
- anything the stack or framework shouldn't expose here
Update the list as you learn — a probe result spawns the next hypothesis. The list is done when you have
tested or deliberately ruled out every item, not when the clock runs out.

### 4. Test each hypothesis for real
Baseline vs probe via `http_replay` / `http_replay_raw` / `inject_probe` and the relevant infra-security
tools. Never a bare 200 — compare against the baseline and read the whole response. For each item: confirm,
rule out with a reason, or split it into sharper sub-hypotheses.

### 5. Generate traffic when the capture is too thin
If a hypothesis needs a request the corpus doesn't hold — an unreached endpoint, a form you haven't
submitted, a state you haven't entered — **make it happen**: drive the app with hackbrowser (`crawl`,
`navigate`, `submit_form`, `click`) to exercise that path, then test the new requests it produces. Do not
abandon a hypothesis just because the passive capture didn't already contain it.

### 6. Look for a skill before you improvise — then improvise if there isn't one
A new hypothesis may have its own skill (`skill` search by cwe / tech / keyword). If it does, load it and
follow it. If it doesn't, you are testing the unknown — do it from first principles, carefully, and note
it so a skill can be written later.

## How to close (and how to report)

You may close only when your working list is genuinely exhausted — every floor unit worked and every
hypothesis tested or ruled out. Then:
- **Found something real?** Report it, at the severity you can prove, even low/info if it is real.
- **Clean?** Record honest coverage: what you explored (which endpoints, params, hypotheses) and WHY it is
  clean — not a bare "no vuln found". An honest, specific empty result is a valid outcome; a lazy one is not.

Do not close with "checked the skills, nothing found." That is the failure this skill exists to prevent.
