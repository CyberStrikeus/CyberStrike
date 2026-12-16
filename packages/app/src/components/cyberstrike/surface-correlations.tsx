"use client";

// Attack Surface · Correlations — a hierarchical edge-bundling view of the whole
// engagement on one ring: assets, test cases, findings and agents, with arcs for
// what connects to what. Fed by REAL methodology data:
//   • test cases   ← coverage notes (an (asset, class) row = that cell was tested)
//   • tested/cov   ← per-asset coverage (completedChecks / coveragePercent)
//   • findings     ← reported vulns
//   • agents       ← finding.source_agent
// Vuln-chain edges (correlation-hunter) are a follow-up; not fabricated here.

import * as React from "react";

import { type Finding, sevMeta } from "@/components/cyberstrike/findings/data";
import { API } from "@/components/cyberstrike/findings/live";
import { type Sess } from "@/components/cyberstrike/surface-ops";

type Kind = "asset" | "test" | "finding" | "agent";
type Ent = {
  id: string; name: string; kind: Kind;
  tested?: boolean; cov?: number; outcome?: "vuln" | "clean"; sev?: Finding["sev"];
};
type Rel = "tested" | "confirmed" | "on" | "found";
type Edge = { a: string; b: string; rel: Rel };

type Note = { asset: string; class: string; scope?: string };
type AssetCov = { asset: string; totalChecks: number; completedChecks: number; vulnerableChecks: number; coveragePercent: number };
type Cov = { notes: Note[]; assets: AssetCov[] };

const TYPE: Record<Kind, { color: string; label: string }> = {
  asset: { color: "#22d3ee", label: "Asset" },
  test: { color: "#e8b23a", label: "Test case" },
  finding: { color: "#f0455f", label: "Finding" },
  agent: { color: "#a78bfa", label: "Agent" },
};
const SEV_COLOR: Record<string, string> = { Critical: "#f0455f", High: "#f3883e", Medium: "#e8b23a", Low: "#45b6e0", Info: "#8b9bb4" };
const REL_COLOR: Record<Rel, string> = { tested: "#22d3ee", confirmed: "#f0455f", on: "#2b6b7a", found: "#a78bfa" };
const REL_LABEL: Record<Rel, string> = { tested: "test on asset", confirmed: "test confirmed finding", on: "finding on asset", found: "found by agent" };
const UNTESTED = "#5b6b86";
const GROUPS: Kind[] = ["asset", "test", "finding", "agent"];

const norm = (s: string) => s.toLowerCase().trim();
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function fetchJson<T>(path: string): Promise<T | null> {
  return fetch(`${API}${path}`, { credentials: "include" })
    .then((r) => (r.ok ? (r.json() as Promise<T>) : null))
    .catch(() => null);
}

// Catmull-Rom spline through the control points → a smoothly bundled arc.
function spline(pts: [number, number][]): string {
  if (pts.length < 2) return "";
  const p = [pts[0], ...pts, pts[pts.length - 1]];
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < p.length - 2; i++) {
    const [x0, y0] = p[i - 1], [x1, y1] = p[i], [x2, y2] = p[i + 1], [x3, y3] = p[i + 2];
    d += `C${x1 + (x2 - x0) / 6},${y1 + (y2 - y0) / 6} ${x2 - (x3 - x1) / 6},${y2 - (y3 - y1) / 6} ${x2},${y2}`;
  }
  return d;
}

// Build the entity set + edges from the scoped findings and real coverage data.
function model(findings: Finding[], hosts: string[], cov: Cov) {
  const ents = new Map<string, Ent>();
  const put = (e: Ent) => { if (!ents.has(e.id)) ents.set(e.id, e); return e.id; };
  const edges: Edge[] = [];
  const covByAsset = new Map(cov.assets.map((a) => [a.asset, a]));
  const notesByAsset = new Map<string, Set<string>>();
  for (const n of cov.notes) { const s = notesByAsset.get(n.asset) ?? new Set(); s.add(n.class); notesByAsset.set(n.asset, s); }

  const findingsByAsset = new Map<string, Finding[]>();
  for (const f of findings) { const l = findingsByAsset.get(f.asset) ?? []; l.push(f); findingsByAsset.set(f.asset, l); }

  const assetIds = new Set<string>([...hosts, ...cov.notes.map((n) => n.asset), ...findings.map((f) => f.asset), ...cov.assets.map((a) => a.asset)]);
  assetIds.delete("—");
  for (const a of assetIds) {
    const c = covByAsset.get(a);
    const tested = (notesByAsset.get(a)?.size ?? 0) > 0 || (c?.completedChecks ?? 0) > 0 || (findingsByAsset.get(a)?.length ?? 0) > 0;
    put({ id: `as:${a}`, name: a, kind: "asset", tested, cov: c?.coveragePercent });
  }

  // test cases ← coverage notes; outcome = vuln if a matching finding exists on that asset
  const matches = (cls: string, f: Finding) => {
    const c = norm(cls);
    return norm(f.category).includes(c) || c.includes(norm(f.category)) || norm(f.title).includes(c);
  };
  // One test node per (asset, class) cell — a cell tested N times is still one test case.
  const seenTest = new Set<string>();
  for (const n of cov.notes) {
    const key = `${n.asset}::${n.class}`;
    if (seenTest.has(key)) continue;
    seenTest.add(key);
    const hit = (findingsByAsset.get(n.asset) ?? []).filter((f) => matches(n.class, f));
    const tid = put({ id: `t:${key}`, name: n.class, kind: "test", outcome: hit.length ? "vuln" : "clean" });
    if (assetIds.has(n.asset)) edges.push({ a: tid, b: `as:${n.asset}`, rel: "tested" });
    for (const f of hit) edges.push({ a: tid, b: `f:${f.id}`, rel: "confirmed" });
  }

  // findings + agents
  const agents = new Set<string>();
  for (const f of findings) {
    put({ id: `f:${f.id}`, name: f.title, kind: "finding", sev: f.sev });
    if (assetIds.has(f.asset)) edges.push({ a: `f:${f.id}`, b: `as:${f.asset}`, rel: "on" });
    if (f.runner) {
      const aid = `ag:${f.runner}`;
      if (!agents.has(f.runner)) { agents.add(f.runner); put({ id: aid, name: f.runner, kind: "agent" }); }
      edges.push({ a: `f:${f.id}`, b: aid, rel: "found" });
    }
  }

  return { nodes: [...ents.values()], edges };
}

export function SurfaceCorrelations({ sessions, session, preview }: { sessions: Sess[]; session: string; preview?: Cov }) {
  const scoped = React.useMemo(
    () => (session === "all" ? sessions : sessions.filter((s) => s.rootId === session)),
    [sessions, session],
  );

  const [cov, setCov] = React.useState<Cov | null>(preview ?? null);
  React.useEffect(() => {
    if (preview) { setCov(preview); return; }
    let live = true;
    setCov(null);
    (async () => {
      const roots = [...new Set(scoped.map((s) => s.rootId))];
      const parts = await Promise.all(roots.map(async (r) => {
        const [notes, assets] = await Promise.all([
          fetchJson<Note[]>(`/methodology/session/${encodeURIComponent(r)}/coverage-notes`),
          fetchJson<AssetCov[]>(`/methodology/session/${encodeURIComponent(r)}/intel/coverage/assets`),
        ]);
        return { notes: notes ?? [], assets: assets ?? [] };
      }));
      if (live) setCov({ notes: parts.flatMap((p) => p.notes), assets: parts.flatMap((p) => p.assets) });
    })();
    return () => { live = false; };
  }, [scoped, preview]);

  const findings = React.useMemo(() => {
    const seen = new Map<string, Finding>();
    for (const s of scoped) for (const f of s.findings) if (!seen.has(f.id) || f.mins < seen.get(f.id)!.mins) seen.set(f.id, f);
    return [...seen.values()];
  }, [scoped]);
  const hosts = React.useMemo(() => [...new Set(scoped.flatMap((s) => s.hosts))], [scoped]);

  const built = React.useMemo(() => (cov ? model(findings, hosts, cov) : null), [findings, hosts, cov]);

  // ── layout (manual radial, grouped by kind) ──
  const wrap = React.useRef<HTMLDivElement>(null);
  const [size, setSize] = React.useState({ w: 0, h: 0 });
  React.useEffect(() => {
    const el = wrap.current; if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el); setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const [on, setOn] = React.useState<Set<Kind>>(() => new Set(GROUPS));
  const [untestedOnly, setUntestedOnly] = React.useState(false);
  const [hover, setHover] = React.useState<string | null>(null);

  const laid = React.useMemo(() => {
    if (!built || !size.w || !size.h) return null;
    const R = Math.min(size.w, size.h) / 2;
    const leafR = R - 150, innerR = R * 0.32;
    const order = [...built.nodes].sort((a, b) =>
      GROUPS.indexOf(a.kind) - GROUPS.indexOf(b.kind) || a.name.localeCompare(b.name));
    const n = order.length || 1;
    const pos = new Map<string, { x: number; y: number; a: number; kind: Kind }>();
    order.forEach((e, i) => {
      const ang = (i / n) * Math.PI * 2 - Math.PI / 2;
      pos.set(e.id, { x: Math.cos(ang) * leafR, y: Math.sin(ang) * leafR, a: ang, kind: e.kind });
    });
    const gAng = new Map<Kind, number>();
    GROUPS.forEach((g) => {
      const xs = order.filter((e) => e.kind === g).map((e) => pos.get(e.id)!.a);
      if (xs.length) gAng.set(g, Math.atan2(d3mean(xs.map(Math.sin)), d3mean(xs.map(Math.cos))));
    });
    const anchor = (k: Kind): [number, number] => { const a = gAng.get(k) ?? 0; return [Math.cos(a) * innerR, Math.sin(a) * innerR]; };
    return { order, pos, anchor, R };
  }, [built, size]);

  const adj = React.useMemo(() => {
    const m = new Map<string, { other: string; rel: Rel }[]>();
    for (const e of built?.edges ?? []) {
      (m.get(e.a) ?? m.set(e.a, []).get(e.a)!).push({ other: e.b, rel: e.rel });
      (m.get(e.b) ?? m.set(e.b, []).get(e.b)!).push({ other: e.a, rel: e.rel });
    }
    return m;
  }, [built]);

  const near = React.useCallback((id: string, depth = 2) => {
    const dist = new Map([[id, 0]]); const q = [id];
    while (q.length) {
      const cur = q.shift()!; const d = dist.get(cur)!;
      if (d >= depth) continue;
      for (const { other } of adj.get(cur) ?? []) if (!dist.has(other)) { dist.set(other, d + 1); q.push(other); }
    }
    return dist;
  }, [adj]);

  // NB: never early-return before the canvas mounts — the ResizeObserver binds to `wrap`, and if the
  // first (loading) render swaps it for an Empty state the observer never attaches and size stays 0.
  const nodes = built?.nodes ?? [];
  const edges = built?.edges ?? [];
  const byId = new Map(nodes.map((e) => [e.id, e]));
  const nodeVisible = (e: Ent) => on.has(e.kind) && (!untestedOnly || (e.kind === "asset" && !e.tested));
  const litSet = hover ? near(hover, 2) : null;
  const assets = nodes.filter((e) => e.kind === "asset");
  const testedN = assets.filter((a) => a.tested).length;
  const empty = !nodes.length;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* controls */}
      <div className="flex flex-wrap items-center gap-2 px-1 pb-2">
        {GROUPS.map((k) => {
          const count = nodes.filter((e) => e.kind === k).length;
          if (!count) return null;
          const off = !on.has(k);
          return (
            <button key={k} onClick={() => setOn((p) => { const s = new Set(p); s.has(k) ? s.delete(k) : s.add(k); return s; })}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-opacity ${off ? "opacity-40" : ""}`}>
              <span className="size-2 rounded-full" style={{ background: TYPE[k].color }} /> {TYPE[k].label}s <span className="tabular-nums text-muted-foreground">{count}</span>
            </button>
          );
        })}
        <button onClick={() => setUntestedOnly((v) => !v)}
          className={`rounded-full border px-2.5 py-1 text-xs ${untestedOnly ? "border-cyan-500/60 bg-cyan-500/10 text-cyan-300" : ""}`}>
          ◎ Untested only
        </button>
        <span className="ml-auto flex items-center gap-3 text-xs text-muted-foreground">
          <span><b className="text-foreground">{testedN}</b>/{assets.length} assets tested</span>
          <span style={{ color: UNTESTED }}>{assets.length - testedN} untested</span>
          <span className="text-rose-400">{nodes.filter((e) => e.kind === "finding").length} findings</span>
        </span>
      </div>

      {/* canvas */}
      <div ref={wrap} className="relative min-h-0 flex-1 overflow-hidden rounded-xl border bg-background">
        {laid && (
          <svg width={size.w} height={size.h} viewBox={`${-size.w / 2} ${-size.h / 2} ${size.w} ${size.h}`} className="absolute inset-0">
            <g>
              {edges.map((e, i) => {
                const pa = laid.pos.get(e.a), pb = laid.pos.get(e.b); if (!pa || !pb) return null;
                const ea = byId.get(e.a)!, eb = byId.get(e.b)!;
                if (!nodeVisible(ea) || !nodeVisible(eb)) return null;
                const lit = litSet ? litSet.has(e.a) && litSet.has(e.b) : false;
                const ctrl: [number, number][] = pa.kind === pb.kind
                  ? [[pa.x, pa.y], laid.anchor(pa.kind), [pb.x, pb.y]]
                  : [[pa.x, pa.y], laid.anchor(pa.kind), [0, 0], laid.anchor(pb.kind), [pb.x, pb.y]];
                return <path key={i} d={spline(ctrl)} fill="none" stroke={REL_COLOR[e.rel]}
                  strokeWidth={lit ? 1.9 : 1} strokeOpacity={litSet ? (lit ? 0.9 : 0.03) : 0.22}
                  style={{ mixBlendMode: "screen" }} />;
              })}
              {laid.order.map((e) => {
                const p = laid.pos.get(e.id)!;
                const vis = nodeVisible(e);
                const faded = litSet ? !litSet.has(e.id) : false;
                const c = e.kind === "finding" ? SEV_COLOR[e.sev ?? "Info"] : TYPE[e.kind].color;
                const untested = e.kind === "asset" && !e.tested;
                const left = p.a >= Math.PI / 2 || p.a < -Math.PI / 2;
                return (
                  <g key={e.id} transform={`translate(${p.x},${p.y})`}
                    style={{ cursor: "pointer", opacity: !vis ? 0.06 : faded ? 0.12 : 1 }}
                    onMouseEnter={() => setHover(e.id)} onMouseLeave={() => setHover((h) => (h === e.id ? null : h))}>
                    <circle r={11} fill="transparent" />
                    <circle r={e.kind === "finding" && e.sev === "Critical" ? 5 : 4.3}
                      fill={untested ? "none" : c} stroke={untested ? UNTESTED : "none"}
                      strokeWidth={untested ? 1.5 : 0} strokeDasharray={untested ? "2 2.5" : undefined} />
                    {e.kind === "test" && <circle r={1.7} fill={e.outcome === "vuln" ? "#f0455f" : "#34d399"} />}
                    <text x={left ? -8 : 8} dy="0.32em" fontSize={10.5}
                      textAnchor={left ? "end" : "start"}
                      transform={left ? `rotate(180 ${left ? -8 : 8} 0)` : undefined}
                      fill={untested ? UNTESTED : c}
                      style={{ fontWeight: litSet && litSet.has(e.id) ? 700 : 400, paintOrder: "stroke", stroke: "var(--background)", strokeWidth: 3 }}>
                      {short(e.name, 24)}{untested ? " · untested" : ""}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
        )}
        {cov === null && empty && <div className="absolute inset-0 grid place-items-center text-xs text-muted-foreground">Loading correlations…</div>}
        {cov !== null && empty && (
          <div className="absolute inset-0 grid place-items-center p-8 text-center">
            <div className="space-y-1">
              <p className="font-medium">No correlations yet</p>
              <p className="text-sm text-muted-foreground">Run a web session — assets, test cases, findings and agents appear here as they are reported.</p>
            </div>
          </div>
        )}
        <div className="pointer-events-none absolute bottom-3 left-4 max-w-[60%] text-[11px] text-muted-foreground">
          Hierarchical edge bundling. Hover anything to trace its connections. Test cases ← coverage notes; tested/untested ← per-asset coverage. Vuln-chain edges come from the correlation-hunter agent.
        </div>
        {hover && byId.get(hover) && <Tip ent={byId.get(hover)!} near={near} byId={byId} />}
      </div>
    </div>
  );
}

function d3mean(xs: number[]) { return xs.reduce((a, b) => a + b, 0) / (xs.length || 1); }

function Tip({ ent, near, byId }: { ent: Ent; near: (id: string, d?: number) => Map<string, number>; byId: Map<string, Ent> }) {
  const dist = near(ent.id, 2);
  const conn = [...dist.keys()].filter((k) => k !== ent.id).map((k) => byId.get(k)!).filter(Boolean);
  const cnt = (k: Kind) => conn.filter((e) => e.kind === k).length;
  const meta = ent.kind === "asset" ? (ent.tested ? `${cnt("test")} tests · ${cnt("finding")} findings${ent.cov != null ? ` · ${Math.round(ent.cov)}% coverage` : ""}` : "not tested yet")
    : ent.kind === "test" ? (ent.outcome === "vuln" ? "confirmed a finding" : "came back clean")
      : ent.kind === "agent" ? `${cnt("finding")} findings on ${cnt("asset")} assets`
        : `${ent.sev}`;
  return (
    <div className="pointer-events-none absolute right-3 top-3 max-w-[280px] rounded-lg border bg-background/95 p-3 text-xs shadow-xl backdrop-blur">
      <div className="font-semibold">{ent.name}</div>
      <div className="mt-0.5 text-muted-foreground">{TYPE[ent.kind].label} · {meta}</div>
      {ent.kind === "asset" && !ent.tested && <div className="mt-1.5 text-amber-400">⚠ no test cases run on this asset</div>}
    </div>
  );
}

