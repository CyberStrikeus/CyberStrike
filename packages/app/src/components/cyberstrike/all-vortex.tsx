"use client";

import {
  Boxes,
  Database,
  FileCode2,
  Fingerprint,
  Loader2,
  Radio,
  Route as RouteIcon,
  Search,
  ShieldAlert,
  Target,
  Users,
} from "lucide-react";
import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import { useWorkspace } from "./workspace";

// A browser for the Vortex store (vortex.db). Two scopes (#50):
//  - "all"     (Library): every session of EVERY project; a `project` column tells them apart.
//  - "project" (Active project): only the active engagement's sessions; no project column.
// Each "table" is a real projection exposed by the backend; rows are aggregated per session and
// rendered generically from their own fields.
const API = process.env.NEXT_PUBLIC_CS_API ?? "";
const MAX_SESS = 15;
const PAGE = 100;

type Sess = { id: string; title?: string; projectID?: string };
type Row = Record<string, unknown> & { session: string; project?: string };

// Known fields that are huge/noisy — never shown as generic columns. `project` is excluded here
// because it is rendered as its own dedicated column (in the "all" scope), not a generic one.
const EXCLUDE = new Set(["rawRequest", "response", "body", "content", "headers", "evidence", "elementRoles", "pageVisitedBy", "sessionID", "requestID", "keyHash", "project"]);

type Table = { key: string; label: string; icon: React.ElementType; load: (id: string) => Promise<Record<string, unknown>[]> };

const j = (url: string) => fetch(`${API}${url}`, { credentials: "include" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
const arr = (v: unknown, ...keys: string[]): Record<string, unknown>[] => {
  if (Array.isArray(v)) return v as Record<string, unknown>[];
  if (v && typeof v === "object") for (const k of keys) { const x = (v as Record<string, unknown>)[k]; if (Array.isArray(x)) return x as Record<string, unknown>[]; }
  return [];
};

const TABLES: Table[] = [
  { key: "transactions", label: "Transactions", icon: RouteIcon, load: (id) => j(`/session/${id}/vortex/captures`).then((d) => arr(d, "requests")) },
  { key: "signals", label: "Signals", icon: Radio, load: (id) => j(`/session/${id}/vortex/signals`).then((d) => arr(d, "signals")) },
  { key: "leads", label: "Leads", icon: Target, load: (id) => j(`/session/${id}/vortex`).then((d) => arr(d, "leads")) },
  { key: "js", label: "JS files", icon: FileCode2, load: (id) => j(`/session/${id}/vortex/captures`).then((d) => arr(d, "jsFiles")) },
  { key: "objects", label: "Objects", icon: Boxes, load: (id) => j(`/session/${id}/web/objects`).then((d) => arr(d, "objects", "items")) },
  { key: "functions", label: "Functions", icon: Fingerprint, load: (id) => j(`/session/${id}/web/functions`).then((d) => arr(d, "functions", "items")) },
  { key: "roles", label: "Roles", icon: Users, load: (id) => j(`/session/${id}/web/roles`).then((d) => arr(d, "roles", "items")) },
  { key: "observations", label: "Observations", icon: Database, load: (id) => j(`/session/${id}/web/observations`).then((d) => arr(d, "observations", "items")) },
];

function columnsOf(rows: Row[]): string[] {
  const keys: string[] = [];
  for (const r of rows.slice(0, 40)) for (const k of Object.keys(r)) if (k !== "session" && !EXCLUDE.has(k) && !keys.includes(k)) keys.push(k);
  return keys.slice(0, 6);
}
function cell(v: unknown): string {
  if (v == null) return "—";
  if (typeof v === "object") return JSON.stringify(v).slice(0, 70);
  return String(v).slice(0, 90);
}

export function CyberStrikeAllVortex({ scope = "all" }: { scope?: "all" | "project" }) {
  const ws = useWorkspace();
  const [sessions, setSessions] = React.useState<Sess[] | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const [table, setTable] = React.useState("transactions");
  const [rows, setRows] = React.useState<Row[] | null>(null);
  const [q, setQ] = React.useState("");
  const [limit, setLimit] = React.useState(PAGE);
  const cache = React.useRef<Record<string, Row[]>>({});

  React.useEffect(() => {
    // "all" spans every project (all=true bypasses the server's active-project filter); "project"
    // uses the default, which the server already scopes to the active engagement.
    j(scope === "all" ? `/session?all=true` : `/session`).then((d) => {
      if (!Array.isArray(d)) return setErr("couldn't list sessions");
      cache.current = {}; // a new session set invalidates any cached table rows
      setSessions(d);
    });
  }, [scope]);

  React.useEffect(() => {
    if (!sessions) return;
    if (cache.current[table]) { setRows(cache.current[table]); return; }
    setRows(null);
    const sess = sessions.slice(0, MAX_SESS);
    const def = TABLES.find((t) => t.key === table)!;
    Promise.all(
      sess.map(async (s) => {
        const name = s.title || s.id;
        const project = s.projectID ? ws.name(s.projectID) : undefined;
        const data = await def.load(s.id);
        return data.map((r) => ({ session: name, project, ...r }) as Row);
      }),
    ).then(async (parts) => {
      let flat = parts.flat();
      // Engagement-owned (cross-session) signals belong to no single session (#50 phase 4), so the
      // per-session load above never returns them. For the signals table, pull them once per project and
      // show them at the top, marked as engagement-level findings.
      if (table === "signals") {
        const pids = [...new Set(sess.map((s) => s.projectID).filter((p): p is string => !!p))];
        const extra = await Promise.all(
          pids.map(async (pid) => arr(await j(`/project/${pid}/vortex/signals`), "signals").map((r) => ({ session: "⋯ engagement", project: ws.name(pid), ...r }) as Row)),
        );
        flat = [...extra.flat(), ...flat];
      }
      cache.current[table] = flat;
      setRows(flat);
    });
  }, [table, sessions]);

  React.useEffect(() => setLimit(PAGE), [q, table]);

  const filtered = React.useMemo(() => {
    if (!rows) return [];
    const n = q.trim().toLowerCase();
    if (!n) return rows;
    return rows.filter((r) => Object.values(r).some((v) => cell(v).toLowerCase().includes(n)));
  }, [rows, q]);
  const cols = React.useMemo(() => columnsOf(filtered), [filtered]);

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><Database className="size-3.5" /> {scope === "all" ? "Library · vortex.db" : "Active project · vortex.db"}</div>
        <h1 className="text-2xl font-semibold tracking-tight">{scope === "all" ? "All Vortex" : "Vortex"}</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          {scope === "all"
            ? <>Browse the Vortex store across every session of <span className="font-medium text-foreground">every project</span> — each table is a live projection of <span className="font-mono text-xs">vortex.db</span>, with the owning project on every row.</>
            : <>Browse this project&apos;s Vortex store — each table is a live projection of what Vortex keeps for the <span className="font-medium text-foreground">active engagement</span> in <span className="font-mono text-xs">vortex.db</span>.</>}
        </p>
      </div>

      {err ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-10 text-center"><ShieldAlert className="size-6 text-muted-foreground" /><p className="text-sm font-medium">Couldn&apos;t reach Vortex</p><p className="text-xs text-muted-foreground">{API || "/"}/session — {err}.</p></div>
      ) : !sessions ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border p-12 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading…</div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
          {/* Tables list */}
          <div className="flex flex-col gap-1 rounded-xl border bg-card p-2">
            <div className="px-2 py-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Tables</div>
            {TABLES.map((t) => {
              const active = t.key === table;
              const count = cache.current[t.key]?.length;
              return (
                <button key={t.key} type="button" onClick={() => setTable(t.key)} className={cn("flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-sm transition-colors", active ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground")}>
                  <span className="flex items-center gap-2"><t.icon className="size-4" /> {t.label}</span>
                  {count != null && <span className="font-mono text-[11px] tabular-nums text-muted-foreground">{count}</span>}
                </button>
              );
            })}
          </div>

          {/* Rows */}
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${TABLES.find((t) => t.key === table)?.label.toLowerCase()}…`} className="h-9 w-full rounded-lg pl-9 sm:w-[260px]" />
              </div>
              <span className="ml-auto text-xs tabular-nums text-muted-foreground">{rows ? `${Math.min(limit, filtered.length)} of ${filtered.length} rows` : ""}</span>
            </div>

            {!rows ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border p-12 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading {TABLES.find((t) => t.key === table)?.label.toLowerCase()} across sessions…</div>
            ) : filtered.length === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-12 text-center">
                <Database className="size-6 text-muted-foreground" />
                <p className="text-sm font-medium">No rows in {TABLES.find((t) => t.key === table)?.label}</p>
                <p className="max-w-md text-xs text-muted-foreground">This Vortex table is empty across all sessions. It fills in as sessions run crawls and the engine analyzes their traffic.</p>
              </div>
            ) : (
              <div className="overflow-hidden rounded-xl border">
                <div className="max-h-[calc(100vh-20rem)] overflow-auto">
                  <table className="w-full border-collapse text-sm">
                    <thead className="sticky top-0 z-10 bg-muted/60 backdrop-blur">
                      <tr className="text-left text-xs text-muted-foreground [&>th]:px-3 [&>th]:py-2 [&>th]:font-medium">
                        {scope === "all" && <th>project</th>}
                        <th>session</th>
                        {cols.map((c) => <th key={c}>{c}</th>)}
                      </tr>
                    </thead>
                    <tbody className="[&>tr]:border-t [&>tr]:border-border">
                      {filtered.slice(0, limit).map((r, i) => (
                        <tr key={i} className="[&>td]:px-3 [&>td]:py-2 [&>td]:align-middle">
                          {scope === "all" && <td className="max-w-0"><p className="truncate text-xs font-medium">{r.project ?? "—"}</p></td>}
                          <td className="max-w-0"><p className="truncate text-xs text-muted-foreground">{r.session}</p></td>
                          {cols.map((c) => <td key={c} className="max-w-0"><p className="truncate font-mono text-xs text-muted-foreground">{cell(r[c])}</p></td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            {rows && filtered.length > limit && (
              <div className="flex justify-center"><button type="button" onClick={() => setLimit((l) => l + PAGE * 3)} className="rounded-lg border px-4 py-2 text-sm text-muted-foreground hover:text-foreground">Load more — {filtered.length - limit} remaining</button></div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
