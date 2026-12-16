"use client";

import { ArrowRight, Bug, CircleDot, FolderKanban, MessagesSquare, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

import { useWorkspace } from "./workspace";
import { NewProjectDialog } from "./new-project";

const API = process.env.NEXT_PUBLIC_CS_API ?? "";

type Sess = { id: string; projectID: string; parentID?: string | null };
type Count = { sessions: number; findings: number };

export function CyberStrikeProjects() {
  const { id: active, setId, projects } = useWorkspace();
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [counts, setCounts] = React.useState<Record<string, Count>>({});

  // Real per-project counts. Session counts come from one GET /session grouped by
  // projectID. Findings attach to root sessions (parentID == null), so we only fetch
  // vulnerabilities for those (~tens), not every child session (~thousands).
  React.useEffect(() => {
    fetch(`${API}/session?limit=5000`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : []))
      .then((sessions: Sess[]) => {
        const sc = (sessions ?? []).reduce<Record<string, number>>((a, s) => {
          a[s.projectID] = (a[s.projectID] ?? 0) + 1;
          return a;
        }, {});
        setCounts(Object.fromEntries(Object.entries(sc).map(([k, v]) => [k, { sessions: v, findings: 0 }])));
        const roots = (sessions ?? []).filter((s) => !s.parentID);
        Promise.all(
          roots.map((r) =>
            fetch(`${API}/session/${encodeURIComponent(r.id)}/vulnerability`, { credentials: "include" })
              .then((x) => (x.ok ? x.json() : []))
              .catch(() => [])
              .then((v: unknown[]) => ({ pid: r.projectID, n: (v ?? []).length })),
          ),
        ).then((res) =>
          setCounts((prev) => {
            const next = { ...prev };
            for (const { pid, n } of res) {
              const cur = next[pid] ?? { sessions: sc[pid] ?? 0, findings: 0 };
              next[pid] = { sessions: cur.sessions, findings: cur.findings + n };
            }
            return next;
          }),
        );
      })
      .catch(() => {});
  }, []);

  const stats = (pid: string): Count => counts[pid] ?? { sessions: 0, findings: 0 };

  function openProject(pid: string) {
    setId(pid);
    router.push("/cs/dashboard");
  }

  return (
    <div className="flex flex-col gap-6 p-4 md:p-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Projects</h1>
          <p className="text-sm text-muted-foreground">
            Each project scopes a target (worktree) and holds its sessions, findings and recon.
          </p>
        </div>
        <Button size="sm" className="gap-1.5" onClick={() => setOpen(true)}>
          <Plus className="size-4" /> New project
        </Button>
      </div>

      {/* Grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {projects.map((p) => {
          const s = stats(p.id);
          const isActive = p.id === active;
          return (
            <Card
              key={p.id}
              className={cn(
                "flex flex-col gap-4 p-5 transition-colors hover:border-foreground/20",
                isActive && "border-primary/40 ring-1 ring-primary/20",
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border bg-muted/40">
                    <FolderKanban className="size-5 text-muted-foreground" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate font-medium">{p.name}</div>
                    <div className="truncate text-xs text-muted-foreground">{p.short}</div>
                  </div>
                </div>
                {isActive ? (
                  <Badge variant="outline" className="shrink-0 gap-1 border-emerald-500/30 text-emerald-500">
                    <CircleDot className="size-3" /> Active
                  </Badge>
                ) : (
                  <Badge variant="secondary" className="shrink-0 font-normal">
                    {p.status}
                  </Badge>
                )}
              </div>

              <div className="flex items-center gap-4 text-sm text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <MessagesSquare className="size-4" /> {s.sessions} sessions
                </span>
                <span className="flex items-center gap-1.5">
                  <Bug className="size-4" /> {s.findings} findings
                </span>
              </div>

              <div className="mt-auto flex items-center justify-end">
                <Button variant="ghost" size="sm" className="gap-1" onClick={() => openProject(p.id)}>
                  Open <ArrowRight className="size-4" />
                </Button>
              </div>
            </Card>
          );
        })}

        {/* New-project tile */}
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex min-h-[172px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
        >
          <Plus className="size-6" />
          <span className="text-sm font-medium">New project</span>
        </button>
      </div>

      <NewProjectDialog open={open} onOpenChange={setOpen} />
    </div>
  );
}
