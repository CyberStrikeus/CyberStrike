"use client";

import { Activity, FolderKanban, Layers, Maximize2, Network, Search, X } from "lucide-react";
import * as React from "react";

import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { useWorkspace } from "@/components/cyberstrike/workspace";
import { type Finding, sevMeta } from "@/components/cyberstrike/findings/data";
import { API, loadEngagementFindings } from "@/components/cyberstrike/findings/live";
import { SurfaceOps, type Sess } from "@/components/cyberstrike/surface-ops";
import { SurfaceCorrelations } from "@/components/cyberstrike/surface-correlations";

// ─── Graph model ─────────────────────────────────────────────────────────────
// Only kinds the project data actually carries get a node: a registrable domain,
// the distinct hosts a session captured, the endpoints its findings reference, and
// the vulns themselves. No synthetic IP / port / parameter / cloud nodes — the
// backend does not report them, so inventing them would mislead.

type Kind = "domain" | "host" | "endpoint" | "finding";
type GNode = {
  id: string; label?: string; kind: Kind; sev?: Finding["sev"];
  find?: Finding; host?: string;
  r: number; deg: number; x: number; y: number; vx: number; vy: number;
};
type GLink = { s: string; t: string };
type Graph = { nodes: GNode[]; links: GLink[] };

const KIND_COLOR: Record<Kind, string> = {
  domain: "#22d3ee", host: "#38bdf8", endpoint: "#a78bfa", finding: "#f0455f",
};
const SEV_COLOR: Record<string, string> = {
  Critical: "#f0455f", High: "#f3883e", Medium: "#e8b23a", Low: "#45b6e0", Info: "#8b9bb4",
};
const SEV_R: Record<string, number> = { Critical: 10, High: 9, Medium: 8, Low: 7, Info: 6 };
const STRUCT = new Set<Kind>(["domain", "host", "endpoint"]);
const nodeColor = (n: GNode) => (n.kind === "finding" ? SEV_COLOR[n.sev ?? "Info"] : KIND_COLOR[n.kind]);

const legendKinds: { kind: Kind; label: string }[] = [
  { kind: "domain", label: "Domain" },
  { kind: "host", label: "Host / Subdomain" },
  { kind: "endpoint", label: "Endpoint" },
  { kind: "finding", label: "Vulnerability" },
];

function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function hashStr(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

// Naive registrable domain (last two labels); an IPv4 literal groups under itself.
function registrable(host: string): string {
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return host;
  const labels = host.split(".");
  return labels.length <= 2 ? host : labels.slice(-2).join(".");
}
const trim = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// Path portion of an endpoint URL/string, for the endpoint node label.
function pathOf(ep?: string): string {
  if (!ep || ep === "—") return "";
  const m = ep.match(/https?:\/\/[^/]+(\/\S*)?/i);
  if (m) return m[1] ?? "/";
  return ep.startsWith("/") ? ep : "";
}

// Build domain → host → endpoint → finding for the scoped sessions. Vulns carry no
// reliable host, so each is attributed to its session's primary captured host
// (hosts[0]); findings from a session with no captured host go under "Unmapped".
function build(sessions: Sess[], seed: number): Graph {
  const r = rng(seed);
  const nodes: GNode[] = [];
  const links: GLink[] = [];
  const add = (n: Pick<GNode, "id" | "kind" | "r"> & Partial<GNode>) =>
    nodes.push({ deg: 0, x: (r() - 0.5) * 1100, y: (r() - 0.5) * 820, vx: 0, vy: 0, ...n });

  const allHosts = new Set<string>();
  const hostFindings = new Map<string, Finding[]>();
  const seen = new Map<string, Set<string>>();
  const unmapped: Finding[] = [];
  const unmappedSeen = new Set<string>();

  for (const s of sessions) {
    for (const h of s.hosts) allHosts.add(h);
    const primary = s.hosts[0];
    for (const f of s.findings) {
      if (!primary) {
        if (!unmappedSeen.has(f.id)) { unmappedSeen.add(f.id); unmapped.push(f); }
        continue;
      }
      const ids = seen.get(primary) ?? new Set<string>();
      if (ids.has(f.id)) continue;
      ids.add(f.id); seen.set(primary, ids);
      const list = hostFindings.get(primary) ?? [];
      list.push(f); hostFindings.set(primary, list);
    }
  }

  const domainOf = (h: string) => `d:${registrable(h)}`;
  for (const d of new Set([...allHosts].map((h) => registrable(h)))) add({ id: `d:${d}`, label: d, kind: "domain", r: 14 });
  for (const h of allHosts) {
    add({ id: `h:${h}`, label: h, kind: "host", r: 8, host: h });
    links.push({ s: domainOf(h), t: `h:${h}` });
  }
  for (const [h, fs] of hostFindings) {
    const eps = new Map<string, string>();
    for (const f of fs) {
      const path = pathOf(f.endpoint);
      let parent = `h:${h}`;
      if (path) {
        const epId = `e:${h}:${path}`;
        if (!eps.has(path)) {
          eps.set(path, epId);
          add({ id: epId, label: trim(path, 26), kind: "endpoint", r: 7, host: h });
          links.push({ s: `h:${h}`, t: epId });
        }
        parent = epId;
      }
      const id = `f:${h}:${f.id}`;
      add({ id, label: trim(f.title, 30), kind: "finding", sev: f.sev, r: SEV_R[f.sev] ?? 7, find: f, host: h });
      links.push({ s: parent, t: id });
    }
  }
  if (unmapped.length) {
    add({ id: "d:unmapped", label: "Unmapped", kind: "domain", r: 13 });
    for (const f of unmapped) {
      const id = `f:u:${f.id}`;
      add({ id, label: trim(f.title, 30), kind: "finding", sev: f.sev, r: SEV_R[f.sev] ?? 7, find: f });
      links.push({ s: "d:unmapped", t: id });
    }
  }

  const deg = new Map<string, number>();
  for (const l of links) { deg.set(l.s, (deg.get(l.s) ?? 0) + 1); deg.set(l.t, (deg.get(l.t) ?? 0) + 1); }
  for (const n of nodes) {
    n.deg = deg.get(n.id) ?? 0;
    if (n.kind === "host") n.r = 7 + Math.min(9, n.deg * 0.8);
  }
  return { nodes, links };
}

function simulate(nodes: GNode[], links: GLink[], ticks: number) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (let t = 0; t < ticks; t++) {
    const alpha = 1 - t / ticks;
    for (let i = 0; i < nodes.length; i++)
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i], b = nodes[j];
        const dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy || 0.01, d = Math.sqrt(d2);
        const f = (5200 / d2) * alpha;
        a.vx += (dx / d) * f; a.vy += (dy / d) * f; b.vx -= (dx / d) * f; b.vy -= (dy / d) * f;
      }
    for (const l of links) {
      const a = byId.get(l.s), b = byId.get(l.t);
      if (!a || !b) continue;
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy) || 0.01;
      const target = 46 + Math.max(a.r, b.r) * 2;
      const k = (d - target) * 0.055 * alpha;
      a.vx += (dx / d) * k; a.vy += (dy / d) * k; b.vx -= (dx / d) * k; b.vy -= (dy / d) * k;
    }
    for (const n of nodes) {
      n.vx += -n.x * 0.0014 * alpha; n.vy += -n.y * 0.0014 * alpha;
      n.vx *= 0.85; n.vy *= 0.85; n.x += n.vx; n.y += n.vy;
    }
  }
}

function fetchJson<T>(path: string): Promise<T | null> {
  return fetch(`${API}${path}`, { credentials: "include" })
    .then((r) => (r.ok ? (r.json() as Promise<T>) : null))
    .catch(() => null);
}

// ─── Detail panel ─────────────────────────────────────────────────────────────

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[96px_1fr] gap-2 py-1.5 text-sm">
      <span className="text-xs uppercase tracking-wide text-muted-foreground">{k}</span>
      <span className="min-w-0 break-words">{v}</span>
    </div>
  );
}

function Detail({ node, graph, onClose }: { node: GNode; graph: Graph; onClose: () => void }) {
  const kindLabel = node.kind === "finding" ? "Vulnerability"
    : node.kind === "endpoint" ? "Endpoint"
      : node.kind === "host" ? "Host / Subdomain" : "Domain";
  const children = graph.links.filter((l) => l.s === node.id).length;
  const f = node.find;
  return (
    <aside className="absolute inset-y-0 right-0 z-20 flex w-[340px] max-w-[88vw] flex-col border-l bg-background/95 backdrop-blur">
      <div className="flex items-start justify-between gap-2 border-b p-4">
        <div className="min-w-0">
          <div className="text-xs uppercase tracking-wide text-muted-foreground">{kindLabel}</div>
          <div className="mt-0.5 break-words text-base font-semibold">{node.label}</div>
        </div>
        <button onClick={onClose} aria-label="Close" className="rounded-md p-1 text-muted-foreground hover:bg-muted">
          <X className="size-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {f ? (
          <>
            <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium ${sevMeta[f.sev].badge}`}>
              <span className={`size-1.5 rounded-full ${sevMeta[f.sev].dot}`} /> {f.sev}
            </span>
            <div className="mt-2 divide-y divide-border/60">
              {f.cvss > 0 && <Row k="CVSS" v={f.cvss.toFixed(1)} />}
              {f.cwe && <Row k="CWE" v={f.cwe} />}
              <Row k="Category" v={f.category} />
              <Row k="Status" v={f.status} />
              <Row k="Host" v={node.host ?? f.asset} />
              <Row k="Endpoint" v={<span className="break-all font-mono text-xs">{f.endpoint}</span>} />
              <Row k="Found by" v={<span className="font-mono text-xs">{f.runner}</span>} />
              <Row k="Age" v={f.age} />
            </div>
            {f.summary && (
              <div className="mt-4">
                <div className="text-xs uppercase tracking-wide text-muted-foreground">Summary</div>
                <p className="mt-1 text-sm text-muted-foreground">{f.summary}</p>
              </div>
            )}
            {f.remediation && (
              <div className="mt-4">
                <div className="text-xs uppercase tracking-wide text-muted-foreground">Remediation</div>
                <p className="mt-1 text-sm text-muted-foreground">{f.remediation}</p>
              </div>
            )}
          </>
        ) : (
          <div className="divide-y divide-border/60">
            {node.kind === "domain" && (
              <>
                <Row k="Hosts" v={String(graph.nodes.filter((n) => n.kind === "host" && n.label && registrable(n.label) === node.label).length || children)} />
                <Row k="Findings" v={String(graph.nodes.filter((n) => n.kind === "finding").length)} />
              </>
            )}
            {node.kind === "host" && (
              <>
                <Row k="Domain" v={node.label ? registrable(node.label) : "—"} />
                <Row k="Endpoints" v={String(graph.links.filter((l) => l.s === node.id && graph.nodes.find((n) => n.id === l.t)?.kind === "endpoint").length)} />
                <Row k="Findings" v={String(graph.nodes.filter((n) => n.kind === "finding" && n.host === node.host).length)} />
              </>
            )}
            {node.kind === "endpoint" && (
              <>
                <Row k="Host" v={node.host ?? "—"} />
                <Row k="Findings" v={String(children)} />
              </>
            )}
            <Row k="Connections" v={String(graph.links.filter((l) => l.s === node.id || l.t === node.id).length)} />
          </div>
        )}
      </div>
    </aside>
  );
}

// ─── Graph view ──────────────────────────────────────────────────────────────

export function CyberStrikeSurfaceGraph() {
  const ws = useWorkspace();
  const project = ws.id;
  const dir = ws.dir(project);

  const [sessions, setSessions] = React.useState<Sess[] | null>(null);
  const [session, setSession] = React.useState<string>("all");
  const [query, setQuery] = React.useState("");
  const [selected, setSelected] = React.useState<string | null>(null);
  const [hover, setHover] = React.useState<string | null>(null);
  const [off, setOff] = React.useState<Set<Kind>>(() => new Set());
  const [ops, setOps] = React.useState(false);
  const [tab, setTab] = React.useState<"map" | "corr">("map");
  React.useEffect(() => { setSession("all"); setQuery(""); setSelected(null); }, [project]);

  // Load the project's sessions + per-session captures and vulns.
  React.useEffect(() => {
    let live = true;
    setSessions(null);
    (async () => {
      // Engagement-wide: one call, not capped by the recent-session window (#54). Each group already
      // carries its real findings; enrich hosts from web/stats for the (few) finding-bearing sessions.
      const groups = await loadEngagementFindings(dir);
      const per = await Promise.all(
        groups.map(async (g) => {
          const stats = await fetchJson<{ endpoints?: number; hosts?: string[] }>(`/session/${encodeURIComponent(g.id)}/web/stats`);
          const fromFindings = [...new Set(g.findings.map((f) => f.asset).filter((h) => h && h !== "—"))];
          const eps = new Set(g.findings.map((f) => f.endpoint).filter((e) => e && e !== "—"));
          return {
            id: g.id,
            rootId: g.rootID,
            parentID: g.parentID,
            label: g.title || g.id,
            hosts: [...new Set([...(stats?.hosts ?? []), ...fromFindings])],
            endpoints: stats?.endpoints ?? eps.size,
            findings: g.findings,
          } satisfies Sess;
        }),
      );
      if (live) setSessions(per);
    })();
    return () => { live = false; };
  }, [project, dir]);

  const scoped = React.useMemo(() => {
    if (!sessions) return null;
    return session === "all" ? sessions : sessions.filter((s) => s.rootId === session);
  }, [sessions, session]);

  const built = React.useMemo(() => {
    if (!scoped) return null;
    const g = build(scoped, hashStr(`${project}|${session}`));
    if (!g.nodes.length) return null;
    simulate(g.nodes, g.links, 420);
    return g;
  }, [scoped, project, session]);

  // Container size + fit transform.
  const wrap = React.useRef<HTMLDivElement>(null);
  const [size, setSize] = React.useState({ w: 0, h: 0 });
  const [view, setView] = React.useState({ k: 1, tx: 0, ty: 0 });
  const pan = React.useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);

  React.useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // Fit the graph whenever it (or the viewport) changes, before manual pan/zoom.
  const fit = React.useCallback(() => {
    if (!built || !size.w || !size.h) return;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const n of built.nodes) { minX = Math.min(minX, n.x); maxX = Math.max(maxX, n.x); minY = Math.min(minY, n.y); maxY = Math.max(maxY, n.y); }
    const pad = size.w < 640 ? 40 : 90;
    const k = Math.min((size.w - pad * 2) / (maxX - minX || 1), (size.h - pad * 2) / (maxY - minY || 1), 2.4);
    setView({ k, tx: size.w / 2 - ((minX + maxX) / 2) * k, ty: size.h / 2 - ((minY + maxY) / 2) * k });
  }, [built, size.w, size.h]);
  React.useEffect(() => { fit(); }, [fit]);

  const onWheel = (e: React.WheelEvent) => {
    const rect = wrap.current?.getBoundingClientRect();
    if (!rect) return;
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    const factor = Math.exp(-e.deltaY * 0.0015);
    setView((v) => {
      const k = Math.max(0.25, Math.min(6, v.k * factor));
      const s = k / v.k;
      return { k, tx: mx - (mx - v.tx) * s, ty: my - (my - v.ty) * s };
    });
  };
  const onDown = (e: React.PointerEvent) => {
    pan.current = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!pan.current) return;
    setView((v) => ({ ...v, tx: pan.current!.tx + (e.clientX - pan.current!.x), ty: pan.current!.ty + (e.clientY - pan.current!.y) }));
  };
  const onUp = () => { pan.current = null; };

  const q = query.trim().toLowerCase();
  const gr = built;
  const byId = React.useMemo(() => new Map((gr?.nodes ?? []).map((n) => [n.id, n])), [gr]);
  const adj = React.useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const n of gr?.nodes ?? []) m.set(n.id, new Set([n.id]));
    for (const l of gr?.links ?? []) { m.get(l.s)?.add(l.t); m.get(l.t)?.add(l.s); }
    return m;
  }, [gr]);

  const focus = hover ?? selected;
  const dim = (id: string) => {
    if (off.size && byId.get(id) && off.has(byId.get(id)!.kind)) return true;
    if (q) { const n = byId.get(id); return !(n?.label?.toLowerCase().includes(q)); }
    if (focus) return !adj.get(focus)?.has(id);
    return false;
  };

  const loading = sessions === null;
  const sessionList = (sessions ?? []).filter((s) => !s.parentID);
  const counts = gr
    ? {
        total: gr.nodes.length,
        hosts: gr.nodes.filter((n) => n.kind === "host").length,
        endpoints: gr.nodes.filter((n) => n.kind === "endpoint").length,
        findings: gr.nodes.filter((n) => n.kind === "finding").length,
      }
    : { total: 0, hosts: 0, endpoints: 0, findings: 0 };
  const selNode = selected ? byId.get(selected) ?? null : null;

  const showLabel = (n: GNode) => {
    if (n.kind === "domain" || n.kind === "host") return size.w >= 640 || n.kind === "domain";
    return n.id === focus || (!!q && (n.label?.toLowerCase().includes(q) ?? false));
  };

  return (
    <div className="flex h-[calc(100svh-3.5rem)] min-h-0 flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <FolderKanban className="size-3.5" /> {ws.name(project)}
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">Attack Surface</h1>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="inline-flex h-9 items-center rounded-md border p-0.5 text-sm">
            <button onClick={() => setTab("map")}
              className={`h-8 rounded px-3 font-medium ${tab === "map" ? "bg-muted" : "text-muted-foreground hover:text-foreground"}`}>Map</button>
            <button onClick={() => setTab("corr")}
              className={`h-8 rounded px-3 font-medium ${tab === "corr" ? "bg-muted" : "text-muted-foreground hover:text-foreground"}`}>Correlations</button>
          </div>
          <button
            onClick={() => setOps(true)}
            className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm font-medium hover:bg-muted"
          >
            <Activity className="size-4 text-emerald-500" /> Live Ops
          </button>
          <Select value={session} onValueChange={setSession} disabled={sessionList.length === 0}>
            <SelectTrigger className="h-9 w-[180px] rounded-md" aria-label="Select session">
              <Layers className="size-4 shrink-0 text-muted-foreground" />
              <SelectValue placeholder="Session" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All sessions ({sessionList.length})</SelectItem>
              {sessionList.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  <span className="block max-w-[220px] truncate">{s.label}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {tab === "map" && (
            <div className="relative min-w-0 flex-1 sm:w-[260px] sm:flex-none">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)}
                placeholder="Search assets…" className="h-9 w-full rounded-md pl-9" />
            </div>
          )}
        </div>
      </div>

      {tab === "corr" && (
        loading
          ? <div className="grid min-h-0 flex-1 place-items-center text-xs text-muted-foreground">Loading attack surface…</div>
          : <SurfaceCorrelations sessions={sessions ?? []} session={session} />
      )}

      {tab === "map" && gr && (
        <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
          {legendKinds.map((l) => {
            const n = gr.nodes.filter((x) => x.kind === l.kind).length;
            if (!n) return null;
            const isOff = off.has(l.kind);
            return (
              <button
                key={l.kind}
                onClick={() => setOff((prev) => { const s = new Set(prev); s.has(l.kind) ? s.delete(l.kind) : s.add(l.kind); return s; })}
                className={`flex items-center gap-1.5 transition-opacity ${isOff ? "opacity-35" : ""}`}
              >
                <span className="size-2.5 rounded-full" style={{ background: KIND_COLOR[l.kind], boxShadow: `0 0 7px ${KIND_COLOR[l.kind]}` }} /> {l.label} <span className="tabular-nums">{n}</span>
              </button>
            );
          })}
          <span className="hidden h-3 w-px bg-border sm:inline-block" />
          <span>{counts.total} nodes</span>
          {counts.endpoints > 0 && <span>{counts.endpoints} endpoint{counts.endpoints === 1 ? "" : "s"}</span>}
          <span className="text-rose-400">{counts.findings} finding{counts.findings === 1 ? "" : "s"}</span>
          {session !== "all" && <span>· scoped to one session</span>}
        </div>
      )}

      {tab === "map" && (
      <div ref={wrap} className="relative min-h-0 flex-1 overflow-hidden rounded-xl border bg-background">
        {gr && size.w > 0 && (
          <svg
            width={size.w} height={size.h}
            className="absolute inset-0 touch-none select-none"
            style={{ cursor: pan.current ? "grabbing" : "grab" }}
            onWheel={onWheel} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}
            onClick={() => setSelected(null)}
          >
            <defs>
              <filter id="sg-soft" x="-80%" y="-80%" width="260%" height="260%">
                <feGaussianBlur stdDeviation="3.2" result="b" />
                <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
              </filter>
            </defs>
            <g transform={`translate(${view.tx},${view.ty}) scale(${view.k})`}>
              {gr.links.map((l, i) => {
                const a = byId.get(l.s), b = byId.get(l.t);
                if (!a || !b) return null;
                const faded = dim(a.id) || dim(b.id);
                return (
                  <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                    stroke={b.kind === "finding" ? nodeColor(b) : KIND_COLOR[b.kind]}
                    strokeWidth={0.8} strokeOpacity={faded ? 0.05 : 0.3} />
                );
              })}
              {gr.nodes.map((n) => {
                const c = nodeColor(n);
                const faded = dim(n.id);
                const sel = n.id === selected;
                return (
                  <g key={n.id} transform={`translate(${n.x},${n.y})`} opacity={faded ? 0.14 : 1}
                    style={{ cursor: "pointer" }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => { e.stopPropagation(); setSelected(n.id); }}
                    onMouseEnter={() => setHover(n.id)} onMouseLeave={() => setHover((h) => (h === n.id ? null : h))}
                  >
                    {sel && <circle r={n.r + 5} fill="none" stroke={c} strokeWidth={1.4} strokeOpacity={0.9} />}
                    <circle r={n.r + 5} fill={c} opacity={0.16} filter="url(#sg-soft)" />
                    <circle r={n.r} fill={STRUCT.has(n.kind) ? "#0b1120" : c}
                      stroke={c} strokeWidth={STRUCT.has(n.kind) ? 2 : 1.3} />
                    {STRUCT.has(n.kind) && <circle r={n.r * 0.32} fill={c} />}
                    {n.label && showLabel(n) && (
                      <text x={n.r + 6} dy="0.34em" fontSize={11} fontWeight={600}
                        fill="currentColor" className="fill-foreground"
                        style={{ paintOrder: "stroke", stroke: "var(--background)", strokeWidth: 3 }}>
                        {n.label}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          </svg>
        )}

        {gr && (
          <div className="absolute bottom-3 right-3 z-10 flex flex-col overflow-hidden rounded-md border bg-background/90 backdrop-blur">
            <button onClick={() => setView((v) => ({ ...v, k: Math.min(6, v.k * 1.25) }))} className="px-2.5 py-1.5 text-sm hover:bg-muted">+</button>
            <button onClick={() => setView((v) => ({ ...v, k: Math.max(0.25, v.k / 1.25) }))} className="border-t px-2.5 py-1.5 text-sm hover:bg-muted">−</button>
            <button onClick={fit} aria-label="Fit" className="border-t px-2.5 py-1.5 hover:bg-muted"><Maximize2 className="size-3.5" /></button>
          </div>
        )}

        {selNode && gr && <Detail node={selNode} graph={gr} onClose={() => setSelected(null)} />}

        {loading && (
          <div className="absolute inset-0 grid place-items-center text-xs text-muted-foreground">
            Loading attack surface…
          </div>
        )}

        {!loading && !gr && (
          <div className="absolute inset-0 grid place-items-center p-8 text-center">
            <div className="flex flex-col items-center gap-3">
              <div className="flex size-12 items-center justify-center rounded-full bg-muted">
                <Network className="size-5 text-muted-foreground" />
              </div>
              <div className="space-y-1">
                <p className="font-medium">No attack surface mapped in {ws.name(project)}</p>
                <p className="text-sm text-muted-foreground">Run a web session to capture hosts and build this project&apos;s graph.</p>
              </div>
            </div>
          </div>
        )}
      </div>
      )}

      {ops && <SurfaceOps sessions={sessions ?? []} project={ws.name(project)} onClose={() => setOps(false)} />}
    </div>
  );
}
