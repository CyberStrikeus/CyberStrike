"use client";

import { Activity, Database, FolderKanban, Loader2, MessagesSquare, Radio, Route as RouteIcon, Zap } from "lucide-react";
import * as React from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

// Platform → Vortex = engine status + overview. KPIs, the chart and the fired-rule
// counts all aggregate the real backend: GET /project, GET /session, and each
// session's /vortex/captures + /vortex/signals. Store: $DATA/vortex.db.
const API = process.env.NEXT_PUBLIC_CS_API ?? "";
const MAX = 20;

type Sess = { id: string; title?: string };
type Point = { name: string; transactions: number; signals: number };
type Sig = { ruleId?: string; category?: string; severity?: string };
type RuleCount = { ruleId: string; category?: string; severity?: string; count: number };

const sevTint = (s?: string) => {
  const k = (s ?? "").toLowerCase();
  if (k === "critical") return "border-red-500/30 text-red-500";
  if (k === "high") return "border-orange-500/30 text-orange-500";
  if (k === "medium") return "border-amber-500/30 text-amber-600 dark:text-amber-400";
  if (k === "low") return "border-sky-500/30 text-sky-500";
  return "text-muted-foreground";
};

function Kpi({ icon: Icon, value, label, loading }: { icon: React.ElementType; value: number; label: string; loading?: boolean }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border bg-card p-4">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted/40">
        <Icon className="size-4 text-muted-foreground" />
      </div>
      <div>
        <div className="text-xl font-semibold tabular-nums">{loading ? "…" : value.toLocaleString("en-US")}</div>
        <div className="text-xs text-muted-foreground">{label}</div>
      </div>
    </div>
  );
}

export function CyberStrikeVortexSettings() {
  const [state, setState] = React.useState<"loading" | "up" | "down">("loading");
  const [projects, setProjects] = React.useState(0);
  const [sessions, setSessions] = React.useState(0);
  const [series, setSeries] = React.useState<Point[]>([]);
  const [rules, setRules] = React.useState<RuleCount[]>([]);
  const [agg, setAgg] = React.useState<"loading" | "done">("loading");

  React.useEffect(() => {
    Promise.all([
      fetch(`${API}/project`, { credentials: "include" }).then((r) => (r.ok ? r.json() : [])).catch(() => []),
      fetch(`${API}/session`, { credentials: "include" }).then((r) => (r.ok ? r.json() : Promise.reject(new Error("session")))),
    ])
      .then(async ([p, s]: [unknown[], Sess[]]) => {
        setProjects(Array.isArray(p) ? p.length : 0);
        setSessions(Array.isArray(s) ? s.length : 0);
        setState("up");
        const results = await Promise.all(
          (s ?? []).slice(0, MAX).map(async (sess) => {
            const [c, g] = await Promise.all([
              fetch(`${API}/session/${encodeURIComponent(sess.id)}/vortex/captures`, { credentials: "include" }).then((r) => (r.ok ? r.json() : { requests: [] })).catch(() => ({ requests: [] })),
              fetch(`${API}/session/${encodeURIComponent(sess.id)}/vortex/signals`, { credentials: "include" }).then((r) => (r.ok ? r.json() : { signals: [] })).catch(() => ({ signals: [] })),
            ]);
            const sigs: Sig[] = g?.signals ?? [];
            return { point: { name: (sess.title || sess.id).slice(0, 14), transactions: c?.requests?.length ?? 0, signals: sigs.length }, sigs };
          }),
        );
        setSeries(results.map((r) => r.point));
        const counts = new Map<string, RuleCount>();
        for (const r of results)
          for (const sig of r.sigs) {
            const key = sig.ruleId ?? "unknown";
            const e = counts.get(key) ?? { ruleId: key, category: sig.category, severity: sig.severity, count: 0 };
            e.count += 1;
            counts.set(key, e);
          }
        setRules(Array.from(counts.values()).sort((a, b) => b.count - a.count));
        setAgg("done");
      })
      .catch(() => { setState("down"); setAgg("done"); });
  }, []);

  const up = state === "up";
  const totalTx = series.reduce((a, p) => a + p.transactions, 0);
  const totalSig = series.reduce((a, p) => a + p.signals, 0);
  const hasData = series.some((p) => p.transactions > 0 || p.signals > 0);

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Activity className="size-3.5" /> Platform · Vortex engine
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">Vortex</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          CyberStrike&apos;s HTTP analysis engine — status and overview. The per-session data lives under{" "}
          <span className="font-medium text-foreground">All Vortex</span> and the active project.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card px-5 py-4">
        <div className="flex size-10 items-center justify-center rounded-xl border bg-muted/40">
          <Activity className={cn("size-5", up ? "text-foreground" : "text-muted-foreground")} />
        </div>
        <div className="flex-1">
          <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Engine</div>
          <div className="flex items-center gap-2">
            {state === "loading" ? (
              <span className="flex items-center gap-1.5 text-base font-semibold"><Loader2 className="size-4 animate-spin text-muted-foreground" /> Checking…</span>
            ) : (
              <>
                <span className="text-base font-semibold">{up ? "Connected" : "Unreachable"}</span>
                <span className="relative flex size-2.5">
                  {up && <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60" />}
                  <span className={cn("relative inline-flex size-2.5 rounded-full", up ? "bg-emerald-500" : "bg-red-500")} />
                </span>
              </>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Database className="size-3.5" /> <span className="font-mono">$DATA/vortex.db</span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi icon={FolderKanban} value={projects} label="Projects" loading={state === "loading"} />
        <Kpi icon={MessagesSquare} value={sessions} label="Sessions" loading={state === "loading"} />
        <Kpi icon={RouteIcon} value={totalTx} label="Transactions" loading={agg === "loading"} />
        <Kpi icon={Radio} value={totalSig} label="Signals" loading={agg === "loading"} />
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        {/* Chart */}
        <div className="rounded-xl border bg-card p-5 lg:col-span-3">
          <div className="mb-1 text-sm font-medium">Captured traffic &amp; signals per session</div>
          <p className="mb-4 text-xs text-muted-foreground">Transactions and signals Vortex holds for each session (latest {MAX}).</p>
          {agg === "loading" ? (
            <div className="flex h-[280px] items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Aggregating…</div>
          ) : series.length === 0 ? (
            <div className="flex h-[280px] flex-col items-center justify-center gap-1 text-center">
              <Activity className="size-6 text-muted-foreground" />
              <p className="text-sm font-medium">No sessions yet</p>
              <p className="text-xs text-muted-foreground">Run a crawl; Vortex activity shows up here.</p>
            </div>
          ) : (
            <>
              <div className="h-[280px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={series} margin={{ top: 4, right: 8, left: -16, bottom: 0 }} barGap={4}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} width={40} />
                    <Tooltip cursor={{ fill: "var(--muted)", opacity: 0.3 }} contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }} labelStyle={{ color: "var(--foreground)" }} />
                    <Bar dataKey="transactions" name="Transactions" fill="var(--chart-2, #60a5fa)" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="signals" name="Signals" fill="var(--chart-1, #2563eb)" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              {!hasData && <p className="mt-2 text-center text-[11px] text-muted-foreground">No captured traffic yet — fills in as sessions run crawls.</p>}
              <div className="mt-3 flex items-center justify-center gap-4 text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: "var(--chart-2, #60a5fa)" }} /> Transactions</span>
                <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: "var(--chart-1, #2563eb)" }} /> Signals</span>
              </div>
            </>
          )}
        </div>

        {/* Rules fired */}
        <div className="rounded-xl border bg-card p-5 lg:col-span-2">
          <div className="mb-1 flex items-center gap-1.5 text-sm font-medium"><Zap className="size-4 text-muted-foreground" /> Rules fired</div>
          <p className="mb-4 text-xs text-muted-foreground">How many times each Vortex rule triggered, across all sessions.</p>
          {agg === "loading" ? (
            <div className="flex h-[240px] items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Counting…</div>
          ) : rules.length === 0 ? (
            <div className="flex h-[240px] flex-col items-center justify-center gap-1 text-center">
              <Zap className="size-6 text-muted-foreground" />
              <p className="text-sm font-medium">No rules fired yet</p>
              <p className="text-xs text-muted-foreground">Rule hits appear once sessions produce signals.</p>
            </div>
          ) : (
            <div className="max-h-[260px] overflow-auto">
              <table className="w-full border-collapse text-sm">
                <thead className="sticky top-0 bg-card">
                  <tr className="text-left text-xs text-muted-foreground [&>th]:pb-2 [&>th]:font-medium">
                    <th>Rule</th><th>Severity</th><th className="text-right">Hits</th>
                  </tr>
                </thead>
                <tbody className="[&>tr]:border-t [&>tr]:border-border">
                  {rules.map((r) => (
                    <tr key={r.ruleId} className="[&>td]:py-2 [&>td]:align-middle">
                      <td><div className="font-mono text-xs">{r.ruleId}</div>{r.category && <div className="text-[11px] text-muted-foreground">{r.category}</div>}</td>
                      <td><Badge variant="outline" className={cn("font-normal capitalize", sevTint(r.severity))}>{r.severity ?? "info"}</Badge></td>
                      <td className="text-right font-mono tabular-nums">{r.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
