"use client";

import {
  Activity,
  ArrowUpRight,
  BarChart3,
  CalendarDays,
  CircleDot,
  Download,
  Globe,
  Info,
  LayoutDashboard,
  Radar,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
  Zap,
} from "lucide-react";
import * as React from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Label,
  Line,
  LineChart,
  PolarGrid,
  PolarRadiusAxis,
  RadialBar,
  RadialBarChart,
  XAxis,
  YAxis,
} from "recharts";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { type Finding } from "@/components/cyberstrike/findings/data";
import { useRouter } from "next/navigation";

import { API, loadEngagementFindings } from "@/components/cyberstrike/findings/live";
import { useWorkspace } from "@/components/cyberstrike/workspace";

// ─── Live dashboard data (#52 phase 1: findings-backed tiles) ─────────────────
// The findings tiles below read the real Vulnerability store for the active
// project (GET /session?directory= → per-session /vulnerability), refetching
// when the workspace switches. The remaining tiles (token spend, sessions,
// hosts, scan activity, agents, trends) are still placeholders pending later
// phases and stay on the sample constants further down.

type Stat = {
  label: string;
  hint: string;
  value: number;
  delta: number | null;
  up: boolean;
  data: { v: number }[];
};

type Recent = { title: string; sev: string; target: string; runner: string; cvss: number; age: string };

type Usage = { rootID?: string; totalTokens?: number; totalCost?: number } | null;

type Derived = {
  loading: boolean;
  total: number;
  confirmed: number;
  crit: number;
  high: number;
  sessions: number;
  tokens: number;
  cost: number;
  captures: number;
  endpoints: number;
  pages: number;
  hosts: number;
  recent: Recent[];
  confirmedBars: { v: number }[];
  surface: { name: string; n: number }[];
  newSpark: { v: number }[];
  sessionSpark: { v: number }[];
  spendSpark: { v: number }[];
  months: { k: string; n: number; v: number }[];
  week: { k: string; n: number }[];
};

type Stats = { captures?: number; endpoints?: number; pages?: number; hosts?: string[] } | null;

const fmtTokens = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n);

const fetchJson = (path: string) =>
  fetch(`${API}${path}`, { credentials: "include" })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);

function useDashboard(): Derived {
  const ws = useWorkspace();
  const dir = ws.dir(ws.id);
  const [data, setData] = React.useState<{ findings: Finding[]; sessions: number; usage: Usage[]; stats: Stats[] } | null>(
    null,
  );

  React.useEffect(() => {
    let live = true;
    setData(null);
    (async () => {
      // Engagement-wide (#54): the recent-session window misses older pentest sessions, so pull all
      // finding-bearing sessions for the project directory in one pass, then enrich usage/web stats.
      const groups = await loadEngagementFindings(dir);
      const [usage, stats] = await Promise.all([
        Promise.all(groups.map((g) => fetchJson(`/session/${encodeURIComponent(g.id)}/usage`))),
        Promise.all(groups.map((g) => fetchJson(`/session/${encodeURIComponent(g.id)}/web/stats`))),
      ]);
      const findings = groups.flatMap((g) => g.findings);
      // Distinct engagements (root sessions) that produced findings.
      const sessions = new Set(groups.map((g) => g.rootID)).size;
      if (live) setData({ findings, sessions, usage, stats });
    })();
    return () => {
      live = false;
    };
  }, [ws.id, dir]);

  return React.useMemo(() => {
    const f = data?.findings ?? [];
    const confirmed = f.filter((x) => x.status === "Confirmed");
    const recent = [...f]
      .sort((a, b) => b.cvss - a.cvss || (a.mins || Infinity) - (b.mins || Infinity))
      .slice(0, 5)
      .map((x) => ({ title: x.title, sev: x.sev, target: x.asset, runner: x.runner, cvss: x.cvss, age: x.age }));
    const surfaceMap = f.reduce<Record<string, number>>((m, x) => {
      m[x.surface] = (m[x.surface] ?? 0) + 1;
      return m;
    }, {});
    const surface = Object.entries(surfaceMap)
      .map(([name, n]) => ({ name, n }))
      .sort((a, b) => b.n - a.n);
    const newSpark = Array.from({ length: 7 }, () => ({ v: 0 }));
    for (const x of f) newSpark[6 - Math.min(6, Math.floor((x.mins || 0) / 1440))].v++;
    const confirmedBars = confirmed.slice(0, 16).map((x) => ({ v: Math.max(1, Math.round(x.cvss)) }));

    // Token/cost: the usage endpoint aggregates a whole session tree by root, so
    // parent and child sessions return the same total — dedupe by rootID.
    const roots = new Map<string, { tokens: number; cost: number }>();
    for (const u of data?.usage ?? [])
      if (u?.rootID) roots.set(u.rootID, { tokens: u.totalTokens ?? 0, cost: u.totalCost ?? 0 });
    const vals = [...roots.values()];
    const tokens = vals.reduce((n, x) => n + x.tokens, 0);
    const cost = vals.reduce((n, x) => n + x.cost, 0);
    const sessions = data?.sessions ?? 0;

    // Web capture stats, summed across the project's sessions (durable store).
    const stats = data?.stats ?? [];
    const captures = stats.reduce((n, s) => n + (s?.captures ?? 0), 0);
    const endpoints = stats.reduce((n, s) => n + (s?.endpoints ?? 0), 0);
    const pages = stats.reduce((n, s) => n + (s?.pages ?? 0), 0);
    // Distinct hosts across the project (union of per-session host lists).
    const hosts = new Set(stats.flatMap((s) => s?.hosts ?? [])).size;

    // Monthly buckets (last 6 months) from finding age: mins is minutes-ago, so
    // the created date is now - mins. Critical count rides the same bucket.
    const now = new Date();
    const months = Array.from({ length: 6 }, (_, i) => {
      const dt = new Date(now.getFullYear(), now.getMonth() - 5 + i, 1);
      return { k: dt.toLocaleString("en-US", { month: "short" }), y: dt.getFullYear(), m: dt.getMonth(), n: 0, v: 0 };
    });
    const week = Array.from({ length: 7 }, (_, i) => {
      const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6 + i);
      return { k: dt.toLocaleString("en-US", { weekday: "short" }), n: 0 };
    });
    for (const x of f) {
      const d = new Date(Date.now() - (x.mins || 0) * 60000);
      const mb = months.find((b) => b.y === d.getFullYear() && b.m === d.getMonth());
      if (mb) {
        mb.n++;
        if (x.sev === "Critical") mb.v++;
      }
      const days = Math.floor((x.mins || 0) / 1440);
      if (days <= 6) week[6 - days].n++;
    }

    return {
      loading: data === null,
      total: f.length,
      confirmed: confirmed.length,
      crit: f.filter((x) => x.sev === "Critical").length,
      high: f.filter((x) => x.sev === "High").length,
      sessions,
      tokens,
      cost,
      captures,
      endpoints,
      pages,
      hosts,
      recent,
      surface,
      confirmedBars: confirmedBars.length ? confirmedBars : [{ v: 0 }],
      newSpark,
      sessionSpark: Array.from({ length: 7 }, () => ({ v: sessions })),
      spendSpark: vals.length ? vals.map((x) => ({ v: x.tokens })) : [{ v: 0 }],
      months: months.map((b) => ({ k: b.k, n: b.n, v: b.v })),
      week,
    };
  }, [data]);
}

// ─── Sample data (still placeholder — wired in later phases) ──────────────────

const sevStyle: Record<string, string> = {
  Critical: "border-transparent bg-rose-500/15 text-rose-500",
  High: "border-transparent bg-orange-500/15 text-orange-500",
  Medium: "border-transparent bg-amber-500/15 text-amber-600 dark:text-amber-400",
  Low: "border-transparent bg-sky-500/15 text-sky-500",
  Info: "border-transparent bg-muted text-muted-foreground",
};

// ─── Small building blocks ───────────────────────────────────────────────────

function EmptyPanel({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-[200px] items-center justify-center px-6 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}

function InfoHint({ text }: { text: string }) {
  return (
    <TooltipProvider>
      <Tooltip delayDuration={50}>
        <TooltipTrigger>
          <Info className="size-4 scale-90 text-muted-foreground" />
          <span className="sr-only">More info</span>
        </TooltipTrigger>
        <TooltipContent>{text}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

// Overview stat with mini sparkline (dashboard-10 stats-card design).
function MiniStat({ s }: { s: Stat }) {
  const config = { v: { label: s.label, color: "var(--chart-2)" } } satisfies ChartConfig;
  return (
    <Card className="h-full">
      <CardHeader className="flex flex-row items-center justify-between gap-5 space-y-0 pt-4 pb-2">
        <CardTitle className="flex items-center gap-2 truncate text-sm font-medium">
          {s.label}
        </CardTitle>
        <InfoHint text={s.hint} />
      </CardHeader>
      <CardContent className="flex flex-col justify-between gap-3 py-4">
        <div className="flex flex-wrap items-center justify-between gap-6">
          <div className="text-3xl font-bold tabular-nums">{s.value.toLocaleString()}</div>
          <ChartContainer className="h-[36px] w-[70px]" config={config}>
            <LineChart accessibilityLayer data={s.data}>
              <Line dataKey="v" type="linear" stroke="var(--color-v)" strokeWidth={1.5} dot={false} />
            </LineChart>
          </ChartContainer>
        </div>
        <div className="flex items-center justify-between gap-5">
          <span className="text-xs text-muted-foreground">
            {s.delta != null ? "Since last week" : "In this project"}
          </span>
          {s.delta != null ? (
            <div className={cn("flex items-center gap-1 text-[13px] font-medium", s.up ? "text-emerald-500" : "text-red-500")}>
              {s.delta}%
              {s.up ? <TrendingUp className="size-4" /> : <TrendingDown className="size-4" />}
            </div>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

// Analytics inner stat tile (muted) — dashboard-10 analytics stats-card design.
function InnerTile({
  title,
  value,
  pct,
  delta,
  up,
  prefix = "",
}: {
  title: string;
  value: string;
  pct: number | null;
  delta?: number;
  up?: boolean;
  prefix?: string;
}) {
  return (
    <Card className="h-full w-full bg-muted">
      <CardHeader className="flex flex-row items-center justify-between px-4 pt-2 pb-2">
        <CardTitle className="text-sm font-medium">{title}</CardTitle>
        <Info className="size-4 scale-90 text-muted-foreground" />
      </CardHeader>
      <CardContent className="px-4 pt-0 pb-3">
        <div className="text-lg font-bold sm:text-2xl">
          {prefix}
          {value}
        </div>
        {pct != null ? (
          <div className={cn("flex items-center gap-1 text-xs font-medium", up ? "text-emerald-500" : "text-red-500")}>
            {up ? <TrendingUp className="size-4" /> : <TrendingDown className="size-4" />}
            <span>{pct}%</span>
            <span>
              ({up ? "+" : ""}
              {delta})
            </span>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function PeriodToggle({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Tabs value={value} onValueChange={onChange}>
      <TabsList className="grid h-auto w-full grid-cols-2 p-[3px]">
        <TabsTrigger className="py-[3px]" value="month">Month</TabsTrigger>
        <TabsTrigger className="py-[3px]" value="week">Week</TabsTrigger>
      </TabsList>
    </Tabs>
  );
}

// ─── Overview board ──────────────────────────────────────────────────────────

const scanConfig = { n: { label: "Findings", color: "var(--chart-2)" } } satisfies ChartConfig;

const confirmedConfig = { v: { label: "Confirmed", color: "var(--chart-2)" } } satisfies ChartConfig;
const spendConfig = { v: { label: "Tokens", color: "var(--chart-2)" } } satisfies ChartConfig;

function OverviewBoard({ d }: { d: Derived }) {
  const router = useRouter();
  const stats: Stat[] = [
    {
      label: "New findings",
      hint: "Confirmed and candidate findings in this project",
      value: d.total,
      delta: null,
      up: true,
      data: d.newSpark,
    },
    {
      label: "Hosts discovered",
      hint: "Distinct hosts seen in captures across this project",
      value: d.hosts,
      delta: null,
      up: true,
      data: Array.from({ length: 7 }, () => ({ v: d.hosts })),
    },
    {
      label: "Sessions run",
      hint: "Agent sessions in this project",
      value: d.sessions,
      delta: null,
      up: true,
      data: d.sessionSpark,
    },
  ];

  return (
    <div className="grid auto-rows-auto grid-cols-1 gap-4 lg:grid-cols-9">
      {/* 3 mini stats */}
      {stats.map((s) => (
        <div key={s.label} className="lg:col-span-2">
          <MiniStat s={s} />
        </div>
      ))}

      {/* Token spend */}
      <div className="lg:col-span-3">
        <Card className="h-full">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-normal">Agent token spend</CardTitle>
          </CardHeader>
          <CardContent className="pb-0">
            <div className="text-2xl font-bold">{fmtTokens(d.tokens)}</div>
            <p className="text-xs text-muted-foreground">
              ~${d.cost.toFixed(2)} est. · {d.sessions} {d.sessions === 1 ? "session" : "sessions"}
            </p>
            <ChartContainer config={spendConfig} className="h-[80px] w-full">
              <LineChart data={d.spendSpark} margin={{ top: 5, right: 10, left: 10, bottom: 0 }}>
                <Line type="monotone" dataKey="v" stroke="var(--color-v)" strokeWidth={2} dot={false} activeDot={{ r: 5 }} />
              </LineChart>
            </ChartContainer>
          </CardContent>
        </Card>
      </div>

      {/* Findings over time (real monthly buckets from finding timestamps) */}
      <div className="lg:col-span-6">
        <Card className="h-full">
          <CardHeader>
            <CardTitle>Findings over time</CardTitle>
            <CardDescription>Findings detected per month, last 6 months</CardDescription>
          </CardHeader>
          <CardContent>
            {d.total === 0 ? (
              <EmptyPanel>{d.loading ? "Loading…" : "No findings in this project yet."}</EmptyPanel>
            ) : (
              <ChartContainer config={scanConfig} className="aspect-auto h-[240px] w-full">
                <AreaChart data={d.months} margin={{ left: 12, right: 12 }}>
                  <CartesianGrid vertical={false} />
                  <XAxis dataKey="k" tickLine={false} axisLine={false} tickMargin={8} />
                  <ChartTooltip cursor={false} content={<ChartTooltipContent />} />
                  <defs>
                    <linearGradient id="fillFindings" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="var(--color-n)" stopOpacity={0.8} />
                      <stop offset="95%" stopColor="var(--color-n)" stopOpacity={0.1} />
                    </linearGradient>
                  </defs>
                  <Area dataKey="n" type="natural" fill="url(#fillFindings)" fillOpacity={0.4} stroke="var(--color-n)" />
                </AreaChart>
              </ChartContainer>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Findings confirmed bars (blue) */}
      <div className="lg:col-span-3">
        <Card className="h-full">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-normal">Findings confirmed</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{d.confirmed}</div>
            <p className="text-xs text-muted-foreground">Confirmed of {d.total} in scope · bar = CVSS</p>
            <ChartContainer config={confirmedConfig} className="mt-4 h-[200px] w-full">
              <BarChart data={d.confirmedBars}>
                <Bar dataKey="v" fill="var(--color-v)" radius={4} />
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>
      </div>

      {/* Recent findings */}
      <div className="lg:col-span-6">
        <Card className="h-full">
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div className="space-y-1">
              <CardTitle>Recent findings</CardTitle>
              <CardDescription>Highest-severity across all runners</CardDescription>
            </div>
            <Button variant="ghost" size="sm" className="gap-1 text-xs" onClick={() => router.push("/cs/all-findings")}>
              View all <ArrowUpRight className="size-3.5" />
            </Button>
          </CardHeader>
          <CardContent className="px-0">
            <div className="divide-y">
              {d.recent.length === 0 ? (
                <p className="px-6 py-6 text-sm text-muted-foreground">
                  {d.loading ? "Loading findings…" : "No findings in this project yet."}
                </p>
              ) : (
                d.recent.map((f) => (
                  <div key={f.title} className="flex items-center gap-3 px-6 py-2.5 hover:bg-muted/40">
                    <ShieldAlert className="size-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{f.title}</p>
                      <p className="truncate text-xs text-muted-foreground">{f.target} · {f.runner}</p>
                    </div>
                    <Badge className={cn("shrink-0", sevStyle[f.sev])}>{f.sev}</Badge>
                    <span className="w-14 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{f.age}</span>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Live agents — runtime state (empty until an agent is active) */}
      <div className="lg:col-span-3">
        <Card className="h-full">
          <CardHeader>
            <CardTitle>Live agents &amp; dispatch</CardTitle>
            <CardDescription>Runners active right now</CardDescription>
          </CardHeader>
          <CardContent>
            <EmptyPanel>No agents running right now.</EmptyPanel>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

// ─── Analytics board ─────────────────────────────────────────────────────────

const barConfig = { n: { label: "Findings", color: "var(--chart-1)" } } satisfies ChartConfig;
const surfaceConfig = { n: { label: "Findings", color: "var(--chart-1)" } } satisfies ChartConfig;
const trendConfig = { v: { label: "Critical", color: "var(--chart-2)" } } satisfies ChartConfig;
const gaugeConfig = { attn: { label: "Crit + High", color: "var(--chart-2)" } } satisfies ChartConfig;

function AnalyticsBoard({ d }: { d: Derived }) {
  const router = useRouter();
  const [findingsPeriod, setFindingsPeriod] = React.useState("month");
  const fData = findingsPeriod === "month" ? d.months : d.week;
  const attn = d.crit + d.high;
  const gaugeData = [{ name: "attn", attn, fill: "var(--color-attn)" }];

  return (
    <div className="grid auto-rows-auto grid-cols-6 gap-4">
      {/* Findings — bars + inner tiles */}
      <div className="col-span-6 xl:col-span-3">
        <Card className="h-full w-full">
          <CardHeader className="p-4 sm:p-6">
            <div className="flex items-center justify-between">
              <CardTitle className="text-lg">Findings</CardTitle>
              <PeriodToggle value={findingsPeriod} onChange={setFindingsPeriod} />
            </div>
            <CardDescription>Visualize detection volume over time</CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-0 sm:p-6">
            <div className="grid grid-cols-4 gap-4 sm:grid-cols-5 sm:grid-rows-2">
              <div className="col-span-2 row-start-1 row-end-2">
                <InnerTile title="Total findings" value={String(d.total)} pct={null} />
              </div>
              <div className="col-span-2 sm:row-start-2 sm:row-end-3">
                <InnerTile title="Confirmed" value={String(d.confirmed)} pct={null} />
              </div>
              <div className="col-span-4 sm:col-span-3 sm:row-span-3">
                <ChartContainer className="h-full max-h-[240px] w-full" config={barConfig}>
                  <BarChart accessibilityLayer data={fData} margin={{ top: 20 }}>
                    <CartesianGrid vertical={false} />
                    <XAxis dataKey="k" tickLine={false} tickMargin={10} axisLine />
                    <YAxis dataKey="n" tickLine={false} orientation="right" tickMargin={5} axisLine={false} />
                    <ChartTooltip cursor={false} content={<ChartTooltipContent hideLabel />} />
                    <Bar dataKey="n" fill="var(--color-n)" barSize={16} radius={4} />
                  </BarChart>
                </ChartContainer>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Scan traffic — real totals from the durable capture store */}
      <div className="col-span-6 xl:col-span-3">
        <Card className="h-full w-full">
          <CardHeader className="p-4 sm:p-6">
            <CardTitle className="text-lg">Scan traffic</CardTitle>
            <CardDescription>Captured requests and unique endpoints in this project</CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-0 sm:p-6">
            <div className="grid grid-cols-4 gap-4 sm:grid-cols-5 sm:grid-rows-2">
              <div className="col-span-2 row-start-1 row-end-2">
                <InnerTile title="Requests" value={d.captures.toLocaleString()} pct={null} />
              </div>
              <div className="col-span-2 sm:row-start-2 sm:row-end-3">
                <InnerTile title="Endpoints" value={d.endpoints.toLocaleString()} pct={null} />
              </div>
              <div className="col-span-4 sm:col-span-3 sm:row-span-3">
                <EmptyPanel>
                  {d.captures === 0
                    ? d.loading
                      ? "Loading…"
                      : "No captured traffic yet."
                    : `${d.pages.toLocaleString()} pages covered · no per-period history yet.`}
                </EmptyPanel>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Findings by surface — horizontal bars */}
      <div className="col-span-6 lg:col-span-3 xl:col-span-2">
        <Card className="h-full w-full">
          <CardHeader>
            <CardTitle>Findings by surface</CardTitle>
            <CardDescription>Where issues concentrate</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={surfaceConfig} className="h-[200px] w-full">
              <BarChart layout="vertical" data={d.surface} margin={{ left: 8, right: 24 }}>
                <XAxis type="number" dataKey="n" axisLine={false} tickLine={false} tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="name" axisLine={false} tickLine={false} width={64} tick={{ fontSize: 12 }} />
                <ChartTooltip cursor={{ fillOpacity: 0.06 }} content={<ChartTooltipContent hideLabel />} />
                <Bar dataKey="n" fill="var(--color-n)" barSize={18} radius={[0, 4, 4, 0]} />
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>
      </div>

      {/* Critical severity trend — area */}
      <div className="col-span-6 lg:col-span-3 xl:col-span-2">
        <Card className="h-full w-full">
          <CardHeader>
            <CardTitle>Critical trend</CardTitle>
            <CardDescription>Critical findings per month</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={trendConfig} className="h-[200px] w-full">
              <AreaChart data={d.months} margin={{ left: 8, right: 8, top: 10 }}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="k" tickLine={false} axisLine={false} tickMargin={8} />
                <ChartTooltip cursor={false} content={<ChartTooltipContent hideLabel />} />
                <defs>
                  <linearGradient id="fillTrend" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--color-v)" stopOpacity={0.8} />
                    <stop offset="95%" stopColor="var(--color-v)" stopOpacity={0.1} />
                  </linearGradient>
                </defs>
                <Area dataKey="v" type="natural" fill="url(#fillTrend)" fillOpacity={0.4} stroke="var(--color-v)" />
              </AreaChart>
            </ChartContainer>
          </CardContent>
          <CardFooter className="text-sm text-muted-foreground">
            <span className="flex items-center gap-2 font-medium text-foreground">
              {d.crit} critical in scope <ShieldAlert className="size-4" />
            </span>
          </CardFooter>
        </Card>
      </div>

      {/* Exposure gauge — radial */}
      <div className="col-span-6 lg:col-span-3 xl:col-span-2">
        <Card className="h-full w-full">
          <CardHeader>
            <CardTitle>Exposure</CardTitle>
            <CardDescription>Critical + High needing attention</CardDescription>
          </CardHeader>
          <CardContent className="pb-0">
            <ChartContainer config={gaugeConfig} className="mx-auto aspect-square max-h-[200px]">
              <RadialBarChart data={gaugeData} startAngle={0} endAngle={250} innerRadius={70} outerRadius={100}>
                <PolarGrid gridType="circle" radialLines={false} stroke="none" className="first:fill-muted last:fill-background" polarRadius={[76, 64]} />
                <RadialBar dataKey="attn" background cornerRadius={10} />
                <PolarRadiusAxis tick={false} tickLine={false} axisLine={false}>
                  <Label
                    content={({ viewBox }) => {
                      if (viewBox && "cx" in viewBox && "cy" in viewBox) {
                        return (
                          <text x={viewBox.cx} y={viewBox.cy} textAnchor="middle" dominantBaseline="middle">
                            <tspan x={viewBox.cx} y={viewBox.cy} className="fill-foreground text-4xl font-bold">
                              {attn}
                            </tspan>
                            <tspan x={viewBox.cx} y={(viewBox.cy || 0) + 24} className="fill-muted-foreground">
                              Crit + High
                            </tspan>
                          </text>
                        );
                      }
                    }}
                  />
                </PolarRadiusAxis>
              </RadialBarChart>
            </ChartContainer>
          </CardContent>
          <CardFooter className="flex-col gap-1 text-sm">
            <span className="flex items-center gap-2 font-medium">{d.crit} critical · {d.high} high <ShieldAlert className="size-4" /></span>
          </CardFooter>
        </Card>
      </div>

      {/* Recent vulnerabilities — full width */}
      <div className="col-span-6">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div className="space-y-1">
              <CardTitle>Recent vulnerabilities</CardTitle>
              <CardDescription>Highest-severity confirmed issues in scope</CardDescription>
            </div>
            <Button variant="ghost" size="sm" className="gap-1 text-xs" onClick={() => router.push("/cs/all-findings")}>
              View all <ArrowUpRight className="size-3.5" />
            </Button>
          </CardHeader>
          <CardContent className="px-0">
            <div className="divide-y">
              <div className="hidden grid-cols-[1fr_auto_auto_auto] gap-4 px-6 pb-2 text-xs text-muted-foreground sm:grid">
                <span>Vulnerability</span>
                <span className="w-20 text-right">CVSS</span>
                <span className="w-20 text-right">Severity</span>
                <span className="w-16 text-right">Age</span>
              </div>
              {d.recent.length === 0 ? (
                <p className="px-6 py-6 text-sm text-muted-foreground">
                  {d.loading ? "Loading findings…" : "No findings in this project yet."}
                </p>
              ) : (
                d.recent.map((f) => (
                  <div key={f.title} className="grid grid-cols-[1fr_auto] items-center gap-3 px-6 py-2.5 hover:bg-muted/40 sm:grid-cols-[1fr_auto_auto_auto] sm:gap-4">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{f.title}</p>
                      <p className="truncate text-xs text-muted-foreground">{f.target} · {f.runner}</p>
                    </div>
                    <span className="hidden w-20 text-right text-sm tabular-nums sm:block">{f.cvss.toFixed(1)}</span>
                    <Badge className={cn("justify-self-end sm:w-20 sm:justify-center", sevStyle[f.sev])}>{f.sev}</Badge>
                    <span className="hidden w-16 text-right text-xs text-muted-foreground tabular-nums sm:block">{f.age}</span>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

// ─── Screen ──────────────────────────────────────────────────────────────────

export function CyberStrikeDashboard() {
  const { id: workspace, name, dir } = useWorkspace();
  const d = useDashboard();
  const router = useRouter();

  // Export the engagement's findings as JSON (what's actually in the project, pulled fresh).
  async function exportFindings() {
    const groups = await loadEngagementFindings(dir(workspace));
    const rows = groups.flatMap((g) => g.findings);
    const blob = new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cyberstrike-findings-${workspace || "all"}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex flex-1 flex-col gap-4 p-4 md:p-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Globe className="size-3.5" />
            <span>{name(workspace)}</span>
            <Badge variant="outline" className="gap-1 border-emerald-500/30 text-emerald-500">
              <CircleDot className="size-3" /> Active
            </Badge>
          </div>
          <h1 className="text-2xl font-bold tracking-tight">Dashboard</h1>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className="gap-1.5" onClick={exportFindings}>
            <Download className="size-4" /> Export
          </Button>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={() => router.push("/cs/recon")}>
            <Radar className="size-4" /> New recon
          </Button>
          <Button size="sm" className="gap-1.5" onClick={() => router.push("/cs/sessions")}>
            <Zap className="size-4" /> New session
          </Button>
        </div>
      </div>

      <Tabs defaultValue="overview" className="space-y-4">
        <div className="w-full overflow-x-auto pb-1">
          <TabsList>
            <TabsTrigger value="overview" className="flex items-center gap-2">
              <LayoutDashboard className="size-4" /> Overview
            </TabsTrigger>
            <TabsTrigger value="analytics" className="flex items-center gap-2">
              <BarChart3 className="size-4" /> Analytics
            </TabsTrigger>
            <TabsTrigger value="activity" className="flex items-center gap-2" disabled>
              <Activity className="size-4" /> Activity
            </TabsTrigger>
            <TabsTrigger value="schedule" className="flex items-center gap-2" disabled>
              <CalendarDays className="size-4" /> Schedule
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="overview" className="space-y-4">
          <OverviewBoard d={d} />
        </TabsContent>
        <TabsContent value="analytics" className="space-y-4">
          <AnalyticsBoard d={d} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
