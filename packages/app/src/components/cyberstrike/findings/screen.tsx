"use client";

import { BarChart3, Bug, Download, FolderKanban, Layers, Loader2, ShieldAlert } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { useWorkspace } from "@/components/cyberstrike/workspace";

import { type Finding } from "./data";
import { FindingDetail } from "./detail";
import { FindingsStats } from "./stats";
import { FindingsTable } from "./table";
import { API, type FindingGroup, loadEngagementFindings } from "./live";

export function CyberStrikeFindings() {
  const [sel, setSel] = React.useState<Finding | null>(null);
  const { id: workspace, name, dir } = useWorkspace();
  const projectDir = dir(workspace);
  const [groups, setGroups] = React.useState<FindingGroup[] | null>(null);
  const [session, setSession] = React.useState<string>("all");
  const [loading, setLoading] = React.useState(true);
  const [err, setErr] = React.useState<string | null>(null);

  // Engagement-wide: every finding across every session in this project directory, not
  // capped by the recent-session window. One load; the session filter is applied client-side.
  const reload = React.useCallback(() => {
    setLoading(true);
    return loadEngagementFindings(projectDir)
      .then((g) => setGroups(g))
      .catch((e) => setErr(String(e.message ?? e)))
      .finally(() => setLoading(false));
  }, [projectDir]);
  React.useEffect(() => {
    reload();
  }, [reload]);

  const sessions = React.useMemo(
    () => groups?.map((g) => ({ id: g.id, title: g.title })) ?? null,
    [groups],
  );
  const findings = React.useMemo<Finding[]>(() => {
    if (!groups) return [];
    if (session === "all") return groups.flatMap((g) => g.findings);
    return groups.find((g) => g.id === session)?.findings ?? [];
  }, [groups, session]);

  const exportCsv = React.useCallback(() => {
    if (!findings.length) return;
    const cols = ["id", "title", "sev", "cvss", "cwe", "category", "status", "asset", "endpoint"] as const;
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csv = [cols.join(","), ...findings.map((f) => cols.map((c) => esc(f[c])).join(","))].join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `findings-${name(workspace).replace(/[^\w.-]+/g, "-")}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }, [findings, name, workspace]);

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <FolderKanban className="size-3.5" />
            {name(workspace)}
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">Findings</h1>
        </div>
        <Button size="sm" variant="outline" className="gap-1.5" onClick={exportCsv} disabled={!findings.length}>
          <Download className="size-4" /> Export
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Select value={session} onValueChange={setSession} disabled={!sessions || sessions.length === 0}>
          <SelectTrigger className="h-9 w-[220px] rounded-lg" aria-label="Select session">
            <Layers className="size-4 shrink-0 text-muted-foreground" />
            <SelectValue placeholder="Session" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All sessions ({sessions?.length ?? 0})</SelectItem>
            {(sessions ?? []).map((s) => (
              <SelectItem key={s.id} value={s.id}>{s.title || s.id}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-xs text-muted-foreground tabular-nums">
          {loading ? <Loader2 className="inline size-3.5 animate-spin" /> : `${findings.length} findings`}
        </span>
      </div>

      {err ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-12 text-center">
          <ShieldAlert className="size-6 text-muted-foreground" />
          <p className="text-sm font-medium">Couldn&apos;t reach the vulnerability service</p>
          <p className="max-w-sm text-xs text-muted-foreground">{API || "/"}/session — {err}. Is the CyberStrike server running?</p>
        </div>
      ) : loading && findings.length === 0 ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border p-12 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading findings…</div>
      ) : findings.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-12 text-center">
          <ShieldAlert className="size-6 text-muted-foreground" />
          <p className="text-sm font-medium">No findings yet</p>
          <p className="max-w-md text-xs text-muted-foreground">Vulnerabilities reported by the agents during a session show up here, deduped and severity-scored.</p>
        </div>
      ) : (
        <Tabs defaultValue="insights" className="space-y-4">
          <div className="w-full overflow-x-auto pb-1">
            <TabsList>
              <TabsTrigger value="insights" className="flex items-center gap-2">
                <BarChart3 className="size-4" /> Insights
              </TabsTrigger>
              <TabsTrigger value="findings" className="flex items-center gap-2">
                <Bug className="size-4" /> Findings
                <span className="ml-0.5 rounded bg-muted px-1.5 text-xs tabular-nums text-muted-foreground">
                  {findings.length}
                </span>
              </TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="insights" className="space-y-4">
            <FindingsStats data={findings} sessionCount={session === "all" ? (sessions?.length ?? 0) : 1} />
          </TabsContent>
          <TabsContent value="findings" className="space-y-4">
            <FindingsTable data={findings} onRowClick={setSel} activeId={sel?.id} />
          </TabsContent>
        </Tabs>
      )}

      <FindingDetail finding={sel} onClose={() => setSel(null)} onChanged={reload} />
    </div>
  );
}
