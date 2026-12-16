"use client";

import { BarChart3, Bug, Loader2, ShieldAlert } from "lucide-react";
import * as React from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { type Finding } from "./findings/data";
import { FindingDetail } from "./findings/detail";
import { FindingsStats } from "./findings/stats";
import { FindingsTable } from "./findings/table";
import { API, loadEngagementFindings } from "./findings/live";

// Library-level aggregate: every finding across every project/session (not scoped to the active
// project). One engagement-wide call — not capped by the recent-session window.
export function CyberStrikeAllFindings() {
  const [sel, setSel] = React.useState<Finding | null>(null);
  const [findings, setFindings] = React.useState<Finding[]>([]);
  const [count, setCount] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const [err, setErr] = React.useState<string | null>(null);

  React.useEffect(() => {
    loadEngagementFindings()
      .then((groups) => {
        setCount(groups.length);
        setFindings(groups.flatMap((g) => g.findings));
      })
      .catch((e) => setErr(String(e.message ?? e)))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Bug className="size-3.5" /> Library · across all projects
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">All findings</h1>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground tabular-nums">
          {loading ? (
            <Loader2 className="inline size-3.5 animate-spin" />
          ) : (
            `${findings.length} findings · ${count} session${count === 1 ? "" : "s"}`
          )}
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
          <p className="max-w-md text-xs text-muted-foreground">Vulnerabilities reported by the agents across all your sessions collect here, deduped and severity-scored.</p>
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
            <FindingsStats data={findings} sessionCount={count} />
          </TabsContent>
          <TabsContent value="findings" className="space-y-4">
            <FindingsTable data={findings} onRowClick={setSel} activeId={sel?.id} />
          </TabsContent>
        </Tabs>
      )}

      <FindingDetail finding={sel} onClose={() => setSel(null)} />
    </div>
  );
}
