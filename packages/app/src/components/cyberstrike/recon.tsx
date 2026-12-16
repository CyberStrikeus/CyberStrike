"use client";

import {
  FolderKanban,
  Globe,
  Network,
  Play,
  Radar,
  Search,
  Server,
  ShieldCheck,
  ShieldOff,
} from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

import { API } from "./findings/live";
import type { Target } from "./scope";
import { useWorkspace } from "./workspace";

// Two layers, both real. Assets = the engagement's known inventory (scope store). Live hosts and
// open services = recon0 OUTPUT, fetched from GET /recon/results (ReconStore over each configured
// runner's recon.db / paired data plane) and filtered to this engagement's scope. Empty until a
// recon run produces results — nothing is fabricated.

type AssetType = "Domain" | "Subdomain" | "IP" | "Subnet";
const TYPE: Record<Target["kind"], AssetType> = {
  Domain: "Domain",
  Wildcard: "Subdomain",
  URL: "Domain",
  IP: "IP",
  CIDR: "Subnet",
};
const typeIcon: Record<AssetType, React.ElementType> = { Domain: Globe, Subdomain: Globe, IP: Server, Subnet: Network };
const typeTint: Record<AssetType, string> = {
  Domain: "border-transparent bg-foreground/10 text-foreground",
  Subdomain: "border-transparent bg-sky-500/15 text-sky-500",
  IP: "border-transparent bg-violet-500/15 text-violet-500",
  Subnet: "border-transparent bg-amber-500/15 text-amber-600 dark:text-amber-400",
};

type HostRow = { url: string; host?: string | null; status_code?: number | null; webserver?: string | null; tech: string[]; ips: string[] };
type PortRow = { host: string; ip: string; port: number; service?: string | null; product?: string | null; version?: string | null };
type Results = { subdomains: { host: string; resolved: boolean }[]; hosts: HostRow[]; ports: PortRow[] };

// A host is in the engagement when it matches an in-scope target: exact value, apex suffix, or
// wildcard suffix. IP targets match a host's resolved IP.
function scopeMatcher(targets: Target[]) {
  const hostSuffixes: string[] = [];
  const ips = new Set<string>();
  for (const t of targets) {
    if (t.scope !== "in") continue;
    const v = t.value.toLowerCase().trim();
    if (t.kind === "IP") ips.add(v);
    else if (t.kind === "CIDR") continue;
    else hostSuffixes.push(v.replace(/^\*\./, "").replace(/^https?:\/\//, "").split("/")[0]);
  }
  return (host?: string | null, ip?: string) => {
    const h = (host ?? "").toLowerCase();
    if (h && hostSuffixes.some((s) => h === s || h.endsWith(`.${s}`))) return true;
    if (ip && ips.has(ip)) return true;
    return false;
  };
}

const hostName = (h: HostRow) => h.host || h.url.replace(/^https?:\/\//, "").split("/")[0];

export function CyberStrikeRecon() {
  const { id: project, name, scope } = useWorkspace();
  const router = useRouter();
  const [tab, setTab] = React.useState<"assets" | "hosts" | "services">("assets");
  const [q, setQ] = React.useState("");
  const [results, setResults] = React.useState<Results | null>(null);

  React.useEffect(() => {
    let live = true;
    fetch(`${API}/recon/results`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: Results | null) => {
        if (live) setResults(d);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [project]);

  const targets = scope(project);
  const assets = React.useMemo(
    () => targets.map((t) => ({ value: t.value, type: TYPE[t.kind] ?? "Domain", scope: t.scope, source: t.source })),
    [targets],
  );

  // Real recon0 output, scoped to this engagement.
  const inScope = React.useMemo(() => scopeMatcher(targets), [targets]);
  const hosts = React.useMemo(
    () => (results?.hosts ?? []).filter((h) => inScope(hostName(h), h.ips[0])),
    [results, inScope],
  );
  const services = React.useMemo(
    () => (results?.ports ?? []).filter((p) => inScope(p.host, p.ip)),
    [results, inScope],
  );

  const match = (s: string) => !q.trim() || s.toLowerCase().includes(q.trim().toLowerCase());

  if (assets.length === 0) {
    return (
      <div className="flex flex-col gap-4 p-4 md:p-6">
        <Header name={name(project)} />
        <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-xl border bg-card p-12 text-center">
          <div className="flex size-12 items-center justify-center rounded-full bg-muted">
            <Radar className="size-5 text-muted-foreground" />
          </div>
          <div className="space-y-1">
            <p className="font-medium">No assets in {name(project)} yet</p>
            <p className="text-sm text-muted-foreground">
              Add targets to the engagement scope, then run recon0 from a session to enumerate hosts, IPs and services.
            </p>
          </div>
          <Button size="sm" className="gap-1.5" onClick={() => router.push("/cs/targets")}>
            Add targets
          </Button>
        </div>
      </div>
    );
  }

  const subnets = assets.filter((a) => a.type === "Subnet").length;
  const tiles = [
    { label: "Assets", value: assets.length, icon: Globe, tone: "text-sky-500" },
    { label: "Live hosts", value: hosts.length, icon: Server, tone: "text-emerald-500" },
    { label: "Open ports", value: services.length, icon: Network, tone: "text-violet-500" },
    { label: "Subnets", value: subnets, icon: Network, tone: "text-amber-500" },
  ];

  const statusTint = (s?: number | null) =>
    s == null ? "bg-muted text-muted-foreground" : s < 300 ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : s < 400 ? "bg-sky-500/15 text-sky-500" : "bg-amber-500/15 text-amber-600 dark:text-amber-400";

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <Header name={name(project)} run onRun={() => router.push("/cs/sessions")} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.label} className="flex items-center gap-3 rounded-xl border bg-card p-4">
            <div className="flex size-9 items-center justify-center rounded-lg border bg-muted/40">
              <t.icon className={cn("size-4", t.tone)} />
            </div>
            <div className="leading-tight">
              <div className="text-xl font-semibold tabular-nums">{t.value}</div>
              <div className="text-xs text-muted-foreground">{t.label}</div>
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-col rounded-xl border bg-card">
        <div className="flex flex-col gap-3 p-3 lg:flex-row lg:items-center lg:justify-between">
          <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
            <TabsList>
              <TabsTrigger value="assets">Assets ({assets.length})</TabsTrigger>
              <TabsTrigger value="hosts">Live hosts ({hosts.length})</TabsTrigger>
              <TabsTrigger value="services">Services ({services.length})</TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" className="h-9 w-full rounded-lg pl-9 sm:w-[240px]" />
          </div>
        </div>

        <div className="overflow-x-auto">
          {tab === "assets" && (
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead>Asset</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Scope</TableHead>
                  <TableHead className="hidden md:table-cell">Source</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {assets.filter((a) => match(a.value)).map((a) => {
                  const Icon = typeIcon[a.type];
                  return (
                    <TableRow key={a.value}>
                      <TableCell><span className="flex items-center gap-2 font-mono text-sm"><Icon className="size-3.5 text-muted-foreground" />{a.value}</span></TableCell>
                      <TableCell><Badge className={cn(typeTint[a.type])}>{a.type}</Badge></TableCell>
                      <TableCell>
                        {a.scope === "in"
                          ? <Badge className="border-transparent bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">in scope</Badge>
                          : <Badge variant="secondary" className="text-muted-foreground">out of scope</Badge>}
                      </TableCell>
                      <TableCell className="hidden font-mono text-xs text-muted-foreground md:table-cell">{a.source}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}

          {tab === "hosts" && (
            hosts.length === 0 ? (
              <EmptyOutput kind="hosts" />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40">
                    <TableHead>Host</TableHead>
                    <TableHead>IP</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="hidden md:table-cell">Server</TableHead>
                    <TableHead className="hidden md:table-cell">Tech</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {hosts.filter((h) => match(hostName(h)) || match(h.ips[0] ?? "")).map((h) => (
                    <TableRow key={h.url}>
                      <TableCell><span className="flex items-center gap-2 font-mono text-sm"><Server className="size-3.5 text-muted-foreground" />{hostName(h)}</span></TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">{h.ips[0] ?? "—"}</TableCell>
                      <TableCell><Badge className={cn("border-transparent", statusTint(h.status_code))}>{h.status_code ?? "—"}</Badge></TableCell>
                      <TableCell className="hidden font-mono text-xs text-muted-foreground md:table-cell">{h.webserver ?? "—"}</TableCell>
                      <TableCell className="hidden md:table-cell">
                        <span className="flex flex-wrap gap-1">{(h.tech ?? []).map((t) => <Badge key={t} variant="outline" className="font-normal">{t}</Badge>)}</span>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )
          )}

          {tab === "services" && (
            services.length === 0 ? (
              <EmptyOutput kind="services" />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40">
                    <TableHead>Host : Port</TableHead>
                    <TableHead>Service</TableHead>
                    <TableHead className="hidden md:table-cell">Version</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {services.filter((s) => match(s.host) || match(String(s.port)) || match(s.service ?? "")).map((s, i) => (
                    <TableRow key={`${s.host}:${s.port}:${i}`}>
                      <TableCell className="font-mono text-sm">{s.host}:{s.port}</TableCell>
                      <TableCell><Badge variant="outline" className="font-normal">{s.service ?? "tcp"}</Badge></TableCell>
                      <TableCell className="hidden text-sm text-muted-foreground md:table-cell">{[s.product, s.version].filter(Boolean).join(" ") || "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )
          )}
        </div>
      </div>
    </div>
  );
}

function EmptyOutput({ kind }: { kind: "hosts" | "services" }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 p-12 text-center">
      <Radar className="size-5 text-muted-foreground" />
      <p className="text-sm font-medium">No {kind === "hosts" ? "live hosts" : "services"} yet</p>
      <p className="max-w-sm text-sm text-muted-foreground">
        recon0 has not produced {kind === "hosts" ? "live hosts" : "open services"} in this engagement&apos;s scope. Run recon0 from a session to populate this.
      </p>
    </div>
  );
}

function Header({ name, run, onRun }: { name: string; run?: boolean; onRun?: () => void }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <FolderKanban className="size-3.5" /> {name}
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">Reconnaissance</h1>
      </div>
      {run && (
        <Button size="sm" className="gap-1.5" onClick={onRun}>
          <Play className="size-4" /> Run recon
        </Button>
      )}
    </div>
  );
}
