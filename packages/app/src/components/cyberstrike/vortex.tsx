"use client";

import {
  Activity,
  FileCode2,
  Loader2,
  Radio,
  Route as RouteIcon,
  Search,
  ShieldAlert,
  SignalHigh,
} from "lucide-react";
import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

// Vortex is CyberStrike's ownable HTTP engine (Burp/Caido-like). It runs over a
// session's captured traffic: transactions → deterministic rules → signals.
// Session-scoped (session.ts): GET /:id/vortex/captures → {requests, jsFiles};
// GET /:id/vortex/signals → {signals:[{ruleId,category,severity,title,endpoint,
// method,routed,status}]}. Session list from GET /session.
const API = process.env.NEXT_PUBLIC_CS_API ?? "";

type Sess = { id: string; title?: string };
type Capture = { requestID: string; method: string; host?: string; url?: string; normalizedPath?: string; response?: { status?: number } };
type Signal = { ruleId: string; category?: string; severity?: string; title: string; endpoint?: string; method?: string; routed?: boolean; status?: string };

const sevTint = (s?: string) => {
  const k = (s ?? "").toLowerCase();
  if (k === "critical") return "border-red-500/30 text-red-500";
  if (k === "high") return "border-orange-500/30 text-orange-500";
  if (k === "medium") return "border-amber-500/30 text-amber-600 dark:text-amber-400";
  if (k === "low") return "border-sky-500/30 text-sky-500";
  return "text-muted-foreground";
};
const statusColor = (code?: number) => {
  if (!code) return "text-muted-foreground";
  if (code >= 500) return "text-red-500";
  if (code >= 400) return "text-amber-600 dark:text-amber-400";
  if (code >= 300) return "text-sky-500";
  return "text-emerald-500";
};

function Stat({ icon: Icon, value, label }: { icon: React.ElementType; value: string | number; label: string }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border bg-card p-4">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted/40">
        <Icon className="size-4 text-muted-foreground" />
      </div>
      <div>
        <div className="text-lg font-semibold tabular-nums">{value}</div>
        <div className="text-xs text-muted-foreground">{label}</div>
      </div>
    </div>
  );
}

export function CyberStrikeVortex() {
  const [sessions, setSessions] = React.useState<Sess[] | null>(null);
  const [sid, setSid] = React.useState("");
  const [captures, setCaptures] = React.useState<{ requests: Capture[]; jsFiles: { url: string; hit: boolean }[] } | null>(null);
  const [signals, setSignals] = React.useState<Signal[] | null>(null);
  const [tab, setTab] = React.useState<"signals" | "traffic">("signals");
  const [q, setQ] = React.useState("");
  const [err, setErr] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    fetch(`${API}/session`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: Sess[]) => {
        setSessions(d ?? []);
        if (d && d[0]) setSid(d[0].id);
      })
      .catch((e) => setErr(String(e.message ?? e)));
  }, []);

  React.useEffect(() => {
    if (!sid) return;
    setLoading(true);
    Promise.all([
      fetch(`${API}/session/${encodeURIComponent(sid)}/vortex/captures`, { credentials: "include" }).then((r) => (r.ok ? r.json() : { requests: [], jsFiles: [] })),
      fetch(`${API}/session/${encodeURIComponent(sid)}/vortex/signals`, { credentials: "include" }).then((r) => (r.ok ? r.json() : { signals: [] })),
    ])
      .then(([c, s]) => {
        setCaptures({ requests: c?.requests ?? [], jsFiles: c?.jsFiles ?? [] });
        setSignals(s?.signals ?? []);
      })
      .catch((e) => setErr(String(e.message ?? e)))
      .finally(() => setLoading(false));
  }, [sid]);

  const sigRows = React.useMemo(() => {
    const n = q.trim().toLowerCase();
    return (signals ?? []).filter((s) => !n || [s.title, s.category, s.ruleId, s.endpoint].join(" ").toLowerCase().includes(n));
  }, [signals, q]);
  const capRows = React.useMemo(() => {
    const n = q.trim().toLowerCase();
    return (captures?.requests ?? []).filter((c) => !n || [c.method, c.host, c.url, c.normalizedPath].join(" ").toLowerCase().includes(n));
  }, [captures, q]);

  const sevCount = (sev: string) => (signals ?? []).filter((s) => (s.severity ?? "").toLowerCase() === sev).length;

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Activity className="size-3.5" /> Platform · HTTP engine
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">Vortex</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          CyberStrike&apos;s own HTTP engine. It runs over a session&apos;s captured traffic: transactions → deterministic
          rules → signals (each with its WSTG class and retest routing). Scoped to a session.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Select value={sid} onValueChange={setSid} disabled={!sessions || sessions.length === 0}>
          <SelectTrigger className="h-9 w-[280px] rounded-lg"><SelectValue placeholder={sessions && sessions.length === 0 ? "No sessions" : "Select a session"} /></SelectTrigger>
          <SelectContent>
            {(sessions ?? []).map((s) => <SelectItem key={s.id} value={s.id}>{s.title || s.id}</SelectItem>)}
          </SelectContent>
        </Select>
        {sid && (
          <div className="relative">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter…" className="h-9 w-full rounded-lg pl-9 sm:w-[220px]" />
          </div>
        )}
        {loading && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
      </div>

      {err ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-10 text-center">
          <ShieldAlert className="size-6 text-muted-foreground" />
          <p className="text-sm font-medium">Couldn&apos;t reach the Vortex engine</p>
          <p className="max-w-sm text-xs text-muted-foreground">{API || "/"}/session — {err}. Is the CyberStrike server running?</p>
        </div>
      ) : !sessions ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border p-10 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading…</div>
      ) : sessions.length === 0 || !sid ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-12 text-center">
          <Activity className="size-6 text-muted-foreground" />
          <p className="text-sm font-medium">No sessions yet</p>
          <p className="max-w-md text-xs text-muted-foreground">
            Vortex runs over a session&apos;s captured HTTP traffic. Start a crawl or an engagement, then its transactions
            and deterministic signals show up here.
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat icon={RouteIcon} value={captures?.requests.length ?? 0} label="Transactions" />
            <Stat icon={FileCode2} value={captures?.jsFiles.length ?? 0} label="JS files" />
            <Stat icon={SignalHigh} value={signals?.length ?? 0} label="Signals" />
            <Stat icon={ShieldAlert} value={sevCount("critical") + sevCount("high")} label="Critical / High" />
          </div>

          <div className="flex items-center gap-1 border-b">
            {(["signals", "traffic"] as const).map((t) => (
              <button key={t} type="button" onClick={() => setTab(t)} className={cn("flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm capitalize transition-colors", tab === t ? "border-foreground font-medium" : "border-transparent text-muted-foreground hover:text-foreground")}>
                {t === "signals" ? <Radio className="size-3.5" /> : <RouteIcon className="size-3.5" />}
                {t} <span className="text-xs tabular-nums text-muted-foreground">{t === "signals" ? sigRows.length : capRows.length}</span>
              </button>
            ))}
          </div>

          {tab === "signals" ? (
            sigRows.length === 0 ? (
              <p className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">No signals for this session yet.</p>
            ) : (
              <div className="overflow-hidden rounded-xl border">
                <div className="max-h-[calc(100vh-26rem)] overflow-auto">
                  <table className="w-full border-collapse text-sm">
                    <thead className="sticky top-0 z-10 bg-muted/60 backdrop-blur">
                      <tr className="text-left text-xs text-muted-foreground [&>th]:px-3 [&>th]:py-2 [&>th]:font-medium">
                        <th>Severity</th><th>Signal</th><th>WSTG</th><th>Endpoint</th><th className="text-right">Retest</th>
                      </tr>
                    </thead>
                    <tbody className="[&>tr]:border-t [&>tr]:border-border">
                      {sigRows.map((s, i) => (
                        <tr key={`${s.ruleId}-${i}`} className="[&>td]:px-3 [&>td]:py-2 [&>td]:align-middle">
                          <td><Badge variant="outline" className={cn("font-normal capitalize", sevTint(s.severity))}>{s.severity ?? "info"}</Badge></td>
                          <td><div className="font-medium">{s.title}</div><div className="font-mono text-[11px] text-muted-foreground">{s.ruleId}</div></td>
                          <td className="text-muted-foreground">{s.category ?? "—"}</td>
                          <td className="max-w-0"><p className="truncate font-mono text-xs text-muted-foreground">{s.method ? `${s.method} ` : ""}{s.endpoint ?? "—"}</p></td>
                          <td className="text-right">{s.routed ? <Badge variant="outline" className="border-emerald-500/30 font-normal text-emerald-500">{s.status ?? "routed"}</Badge> : <span className="text-xs text-muted-foreground">—</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )
          ) : capRows.length === 0 ? (
            <p className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">No captured traffic for this session yet.</p>
          ) : (
            <div className="overflow-hidden rounded-xl border">
              <div className="max-h-[calc(100vh-26rem)] overflow-auto">
                <table className="w-full border-collapse text-sm">
                  <thead className="sticky top-0 z-10 bg-muted/60 backdrop-blur">
                    <tr className="text-left text-xs text-muted-foreground [&>th]:px-3 [&>th]:py-2 [&>th]:font-medium">
                      <th>Method</th><th>Host</th><th>Path</th><th className="text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="[&>tr]:border-t [&>tr]:border-border">
                    {capRows.map((c, i) => (
                      <tr key={`${c.requestID}-${i}`} className="[&>td]:px-3 [&>td]:py-2 [&>td]:align-middle">
                        <td><Badge variant="outline" className="font-mono text-[11px] font-normal">{c.method}</Badge></td>
                        <td className="font-mono text-xs text-muted-foreground">{c.host ?? "—"}</td>
                        <td className="max-w-0"><p className="truncate font-mono text-xs text-muted-foreground">{c.normalizedPath ?? c.url ?? "—"}</p></td>
                        <td className={cn("text-right font-mono text-xs tabular-nums", statusColor(c.response?.status))}>{c.response?.status ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
