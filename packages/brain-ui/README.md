# @cyberstrike-io/brain-ui

Paid **SaaS-tier** brain UI — the orchestration screens (Workflows, Agents, agent
config, Workflow Builder, WSTG methodology view). These are the "brain" per the
locked Free/Pro/Enterprise architecture: HANDS (exec) are free/public, the BRAIN
(orchestration) is paid/SaaS and never ships in the community edition.

## How it's wired

This is a **source template**, not a runtime dependency. `@cyberstrike-io/app`'s
`scripts/brain-sync.mjs` runs on `predev`/`prebuild`:

- `CS_TIER=saas` → copies `screens/*` and `routes/*` into the app's tree, so the
  `/cs/workflows` and `/cs/agents` routes exist and the sidebar shows them.
- otherwise (community, the default) → removes those generated files, so the
  brain UI is **not bundled** into the community web build at all.

The generated files in the app are git-ignored. This package is **excluded from
the public GitHub mirror**, so the brain UI source never reaches the community
repo. Single source of truth: the shared shadcn `ui/*` primitives stay in the app
and are reused via `@/` once synced — no duplication.
