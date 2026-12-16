"use client";

import { Activity, Bot, Radio, ServerCog, X } from "lucide-react";
import * as React from "react";

import { type Finding, sevMeta, type Sev } from "@/components/cyberstrike/findings/data";

// Per-session projection shared with the Attack Surface graph: the distinct hosts a
// session captured and the vulns it reported, each carrying its engagement root.
export type Sess = {
  id: string; rootId: string; parentID?: string | null;
  label: string; hosts: string[]; endpoints: number; findings: Finding[];
};

const SEV_ORDER: Sev[] = ["Critical", "High", "Medium", "Low", "Info"];

// Flatten + dedupe findings across the loaded sessions (a finding can be sighted by
// several sessions); keep the most-recent sighting so the feed age is honest.
function allFindings(sessions: Sess[]): Finding[] {
  const byId = new Map<string, Finding>();
  for (const s of sessions) for (const f of s.findings) {
    const prev = byId.get(f.id);
    if (!prev || f.mins < prev.mins) byId.set(f.id, f);
  }
  return [...byId.values()];
}

function SevBar({ findings }: { findings: Finding[] }) {
  const counts = SEV_ORDER.map((sev) => ({ sev, n: findings.filter((f) => f.sev === sev).length })).filter((c) => c.n > 0);
  if (!counts.length) return <span className="text-xs text-muted-foreground">no findings</span>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {counts.map((c) => (
        <span key={c.sev} className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium tabular-nums ${sevMeta[c.sev].badge}`}>
          <span className={`size-1.5 rounded-full ${sevMeta[c.sev].dot}`} /> {c.n}
        </span>
      ))}
    </div>
  );
}

export function SurfaceOps({ sessions, project, onClose }: { sessions: Sess[]; project: string; onClose: () => void }) {
  React.useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  const findings = React.useMemo(() => allFindings(sessions), [sessions]);
  const feed = React.useMemo(() => [...findings].sort((a, b) => a.mins - b.mins), [findings]);

  // Agents = the real source_agents that produced findings.
  const agents = React.useMemo(() => {
    const m = new Map<string, Finding[]>();
    for (const f of findings) { const list = m.get(f.runner) ?? []; list.push(f); m.set(f.runner, list); }
    return [...m.entries()]
      .map(([name, fs]) => ({ name, findings: fs, recent: Math.min(...fs.map((f) => f.mins)) }))
      .sort((a, b) => a.recent - b.recent);
  }, [findings]);

  // Runs = engagement roots; each aggregates the sessions sharing its root.
  const runs = React.useMemo(() => {
    const m = new Map<string, Sess[]>();
    for (const s of sessions) { const list = m.get(s.rootId) ?? []; list.push(s); m.set(s.rootId, list); }
    return [...m.entries()].map(([rootId, group]) => {
      const root = group.find((s) => s.id === rootId) ?? group[0];
      const hosts = new Set<string>(); group.forEach((s) => s.hosts.forEach((h) => hosts.add(h)));
      const fs = allFindings(group);
      return {
        rootId, label: root.label,
        hosts: hosts.size,
        endpoints: group.reduce((n, s) => n + s.endpoints, 0),
        findings: fs,
        recent: fs.length ? Math.min(...fs.map((f) => f.mins)) : Infinity,
      };
    }).sort((a, b) => a.recent - b.recent);
  }, [sessions]);

  const empty = findings.length === 0 && runs.length === 0;
  const live = (mins: number) => mins <= 10;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background">
      <header className="flex items-center justify-between gap-3 border-b px-5 py-3">
        <div className="flex items-center gap-2.5">
          <Radio className="size-5 text-emerald-500" />
          <div>
            <div className="text-xs uppercase tracking-wide text-muted-foreground">{project}</div>
            <h2 className="text-lg font-semibold leading-tight">Live Operations</h2>
          </div>
        </div>
        <div className="flex items-center gap-4">
          <span className="hidden items-center gap-1.5 text-xs text-muted-foreground sm:flex">
            <ServerCog className="size-3.5" /> {runs.length} run{runs.length === 1 ? "" : "s"}
            <span className="mx-1 h-3 w-px bg-border" />
            <Bot className="size-3.5" /> {agents.length} agent{agents.length === 1 ? "" : "s"}
            <span className="mx-1 h-3 w-px bg-border" />
            <Activity className="size-3.5" /> {findings.length} finding{findings.length === 1 ? "" : "s"}
          </span>
          <button onClick={onClose} aria-label="Close" className="rounded-md border px-2.5 py-1.5 text-sm hover:bg-muted">
            <X className="size-4" />
          </button>
        </div>
      </header>

      {empty ? (
        <div className="grid flex-1 place-items-center p-8 text-center">
          <div className="flex max-w-sm flex-col items-center gap-3">
            <div className="flex size-12 items-center justify-center rounded-full bg-muted">
              <Radio className="size-5 text-muted-foreground" />
            </div>
            <p className="font-medium">No live operations</p>
            <p className="text-sm text-muted-foreground">
              Nothing has run in {project} yet. Start a web session — agents, runs and findings appear here as they are reported.
            </p>
          </div>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-px bg-border lg:grid-cols-[320px_1fr_300px]">
          {/* Agents */}
          <section className="min-h-0 overflow-y-auto bg-background p-4">
            <h3 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <Bot className="size-3.5" /> Agents
            </h3>
            <div className="space-y-2">
              {agents.map((a) => (
                <div key={a.name} className="rounded-lg border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-mono text-sm">
                      {live(a.recent) && <span className="size-2 animate-pulse rounded-full bg-emerald-500 shadow-[0_0_8px] shadow-emerald-500" />}
                      {a.name}
                    </span>
                    <span className="text-xs tabular-nums text-muted-foreground">{a.findings.length}</span>
                  </div>
                  <div className="mt-2"><SevBar findings={a.findings} /></div>
                </div>
              ))}
            </div>
          </section>

          {/* Activity feed */}
          <section className="min-h-0 overflow-y-auto bg-background p-4">
            <h3 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <Activity className="size-3.5" /> Recent activity
            </h3>
            {feed.length === 0 ? (
              <p className="text-sm text-muted-foreground">No findings reported yet.</p>
            ) : (
              <ol className="space-y-1.5">
                {feed.map((f) => (
                  <li key={f.id} className="flex items-center gap-3 rounded-md border px-3 py-2">
                    <span className={`size-2 shrink-0 rounded-full ${sevMeta[f.sev].dot} ${live(f.mins) ? "animate-pulse" : ""}`} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{f.title}</div>
                      <div className="truncate text-xs text-muted-foreground">
                        <span className="font-mono">{f.runner}</span> · {f.asset} · {f.category}
                      </div>
                    </div>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{f.age}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {/* Runs */}
          <section className="min-h-0 overflow-y-auto bg-background p-4">
            <h3 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <ServerCog className="size-3.5" /> Runs
            </h3>
            <div className="space-y-2">
              {runs.map((r) => (
                <div key={r.rootId} className="rounded-lg border p-3">
                  <div className="flex items-center gap-1.5">
                    {live(r.recent) && <span className="size-2 animate-pulse rounded-full bg-emerald-500 shadow-[0_0_8px] shadow-emerald-500" />}
                    <span className="truncate text-sm font-medium">{r.label}</span>
                  </div>
                  <div className="mt-1 text-xs tabular-nums text-muted-foreground">
                    {r.hosts} host{r.hosts === 1 ? "" : "s"} · {r.endpoints} endpoint{r.endpoints === 1 ? "" : "s"} · {r.findings.length} finding{r.findings.length === 1 ? "" : "s"}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
