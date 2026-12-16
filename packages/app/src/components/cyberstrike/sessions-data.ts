// Shared session metadata (project → session). Used by the Sessions workspace,
// the global command palette and the Library "All sessions" page.

import { sessionPool } from "./findings/data";

export type SessState = "running" | "done" | "queued";

export const sessionInfo: Record<string, { title: string; target: string; status: SessState }> = {
  "S-241": { title: "Web recon & access-control", target: "acme-corp.com", status: "running" },
  "S-238": { title: "API fuzzing — orders", target: "api.acme-corp.com", status: "done" },
  "S-236": { title: "Auth flow mapping", target: "app.acme-corp.com", status: "done" },
  "S-233": { title: "Staging .git exposure", target: "staging.acme-corp.com", status: "done" },
  "S-229": { title: "Subdomain sweep", target: "*.acme-corp.com", status: "done" },
  "S-184": { title: "Internal host discovery", target: "10.4.0.0/16", status: "running" },
  "S-181": { title: "SMB & RDP audit", target: "10.4.2.0/24", status: "done" },
  "S-177": { title: "AD enumeration", target: "dc01.corp.local", status: "queued" },
};

export const statusDot: Record<SessState, string> = {
  running: "text-sky-500",
  done: "text-emerald-500",
  queued: "text-muted-foreground",
};
export const statusBadge: Record<SessState, string> = {
  running: "border-sky-500/30 text-sky-500",
  done: "border-emerald-500/30 text-emerald-500",
  queued: "border-muted-foreground/30 text-muted-foreground",
};

export type SessionRow = { id: string; project: string; title: string; target: string; status: SessState };

// Flatten every session across every project (for global search / All sessions).
export const allSessions: SessionRow[] = Object.entries(sessionPool).flatMap(([project, ids]) =>
  ids.map((id) => ({
    id,
    project,
    title: sessionInfo[id]?.title ?? id,
    target: sessionInfo[id]?.target ?? "—",
    status: sessionInfo[id]?.status ?? "done",
  })),
);
