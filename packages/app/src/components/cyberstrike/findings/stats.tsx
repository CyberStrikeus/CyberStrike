"use client";

import { BarChart3, Bug, CheckCircle2, CircleDot, ServerCog, ShieldAlert } from "lucide-react";
import * as React from "react";
import { Bar, BarChart, Cell, Label, Pie, PieChart, XAxis, YAxis } from "recharts";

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

import { type Finding, type Sev, severities, surfaces } from "./data";

// Exactly how the stock charts (dashboard-1 "Revenue by Channel") derive color:
// a monochrome ramp off --primary, mixed toward --background. Adapts to any theme.
const mix = (pct: number) => `color-mix(in oklch, var(--primary) ${pct}%, var(--background))`;
const sevColor: Record<Sev, string> = {
  Critical: "var(--primary)",
  High: mix(82),
  Medium: mix(62),
  Low: mix(45),
  Info: mix(30),
};
const sevOrder: Sev[] = ["Critical", "High", "Medium", "Low", "Info"];

const donutConfig: ChartConfig = {
  n: { label: "Findings" },
  Critical: { label: "Critical", color: sevColor.Critical },
  High: { label: "High", color: sevColor.High },
  Medium: { label: "Medium", color: sevColor.Medium },
  Low: { label: "Low", color: sevColor.Low },
  Info: { label: "Info", color: sevColor.Info },
};
const barConfig = donutConfig;

function worstOf<T extends { worst: Sev }>(cur: T, sev: Sev) {
  if (sevOrder.indexOf(sev) < sevOrder.indexOf(cur.worst)) cur.worst = sev;
  return cur;
}

// A KPI tile — the dashboard-2 "Monthly revenue / Orders fulfilled" card design.
function Kpi({
  title,
  icon: Icon,
  value,
  sub,
}: {
  title: string;
  icon: React.ElementType;
  value: string;
  // Honest subtext only — no per-period delta is shown, because there is no real previous-scan
  // baseline to compare against (it was previously fabricated as current × 0.8–0.9).
  sub?: string;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex items-center gap-2 text-muted-foreground">
        <Icon className="size-4" aria-hidden="true" />
        <span className="truncate text-xs font-medium sm:text-sm">{title}</span>
      </div>
      <p className="text-2xl font-semibold tracking-tight tabular-nums sm:text-[28px]">{value}</p>
      {sub && <p className="text-[11px] text-muted-foreground/70">{sub}</p>}
    </div>
  );
}

// A horizontal bar card (assets / categories), each bar colored by worst severity.
function RankCard({
  title,
  icon: Icon,
  rows,
  width,
}: {
  title: string;
  icon: React.ElementType;
  rows: { key: string; n: number; worst: Sev }[];
  width: number;
}) {
  return (
    <div className="flex min-w-0 flex-col rounded-xl border bg-card">
      <div className="flex h-14 items-center justify-between border-b px-4 sm:px-5">
        <div className="flex items-center gap-2.5">
          <Button variant="outline" size="icon" className="size-8" aria-label={title}>
            <Icon className="size-[18px] text-muted-foreground" aria-hidden="true" />
          </Button>
          <h2 className="text-sm font-medium sm:text-base">{title}</h2>
        </div>
        <span className="hidden text-xs text-muted-foreground sm:inline">bar = worst severity</span>
      </div>
      <div className="p-4 sm:p-5">
        <div className="h-[196px] w-full min-w-0">
          <ChartContainer config={{ n: { label: "Findings" } }} className="h-full w-full">
            <BarChart layout="vertical" data={rows} barSize={16} margin={{ top: 0, right: 16, bottom: 0, left: 8 }}>
              <XAxis type="number" axisLine={false} tickLine={false} tick={{ fontSize: 10 }} allowDecimals={false} />
              <YAxis type="category" dataKey="key" axisLine={false} tickLine={false} tick={{ fontSize: 10 }} width={width} />
              <ChartTooltip cursor={{ fillOpacity: 0.06 }} content={<ChartTooltipContent nameKey="key" hideLabel />} />
              <Bar dataKey="n" radius={[0, 4, 4, 0]}>
                {rows.map((r) => (
                  <Cell key={r.key} fill={sevColor[r.worst]} />
                ))}
              </Bar>
            </BarChart>
          </ChartContainer>
        </div>
      </div>
    </div>
  );
}

export function FindingsStats({ data, sessionCount = 1 }: { data: Finding[]; sessionCount?: number }) {
  const stats = React.useMemo(() => {
    const total = data.length;
    const counts = severities.map((s) => ({ sev: s.value, n: data.filter((f) => f.sev === s.value).length }));
    const donutData = counts.map((c) => ({ sev: c.sev, n: c.n, fill: sevColor[c.sev] }));

    const bySurface = surfaces.map((su) => {
      const row: Record<string, string | number> = { surface: su.value };
      for (const se of severities) row[se.value] = data.filter((f) => f.surface === su.value && f.sev === se.value).length;
      return row;
    });

    const rank = (pick: (f: Finding) => string) => {
      const m = new Map<string, { key: string; n: number; worst: Sev }>();
      for (const f of data) {
        const k = pick(f);
        const cur = m.get(k) ?? { key: k, n: 0, worst: "Info" as Sev };
        cur.n += 1;
        worstOf(cur, f.sev);
        m.set(k, cur);
      }
      return [...m.values()].sort((a, b) => b.n - a.n);
    };
    const topAssets = rank((f) => f.asset).slice(0, 6);

    // Category donut: all classes as slices; the breakdown surfaces on hover (no legend).
    const cats = rank((f) => f.category);
    const categoryData = cats.map((c, i) => {
      const t = cats.length <= 1 ? 1 : 1 - i / (cats.length - 1);
      return { category: c.key, n: c.n, fill: mix(28 + t * 62) };
    });

    const open = data.filter((f) => f.status === "Open" || f.status === "Triaging").length;
    const confirmed = data.filter((f) => f.status === "Confirmed").length;
    const critical = counts.find((c) => c.sev === "Critical")?.n ?? 0;
    const high = counts.find((c) => c.sev === "High")?.n ?? 0;

    return {
      total,
      donutData,
      bySurface,
      topAssets,
      categoryData,
      open,
      confirmed,
      critical,
      high,
    };
  }, [data, sessionCount]);

  const catConfig: ChartConfig = {
    n: { label: "Findings" },
    ...Object.fromEntries(stats.categoryData.map((d) => [d.category, { label: d.category, color: d.fill }])),
  };

  return (
    <div className="flex flex-col gap-4">
      {/* KPI row — every tile derived from the real finding set (no fabricated token/duration spend) */}
      <div className="grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
        <Kpi title="Total findings" icon={Bug} value={stats.total.toLocaleString()} sub={`across ${sessionCount} session${sessionCount === 1 ? "" : "s"}`} />
        <Kpi title="Open" icon={CircleDot} value={stats.open.toLocaleString()} sub="awaiting triage" />
        <Kpi title="Confirmed" icon={CheckCircle2} value={stats.confirmed.toLocaleString()} sub="validated" />
        <Kpi title="Critical / High" icon={ShieldAlert} value={(stats.critical + stats.high).toLocaleString()} sub={`${stats.critical} critical · ${stats.high} high`} />
      </div>

      {/* Charts */}
      <div className="grid items-start gap-4 xl:grid-cols-2">
        {/* Left column: severity donut (full "Total Visitor" design) + category donut */}
        <div className="flex min-w-0 flex-col gap-4">
          {/* Findings by Severity — dashboard-11 "Total Visitor - Chart" design, applied 1:1 */}
          <Card className="flex flex-col">
            <CardHeader className="items-center pb-0">
              <CardTitle>Findings by Severity</CardTitle>
              <CardDescription>{stats.total} findings in scope</CardDescription>
            </CardHeader>
            <CardContent className="flex-1 pb-0">
              <ChartContainer config={donutConfig} className="mx-auto h-[250px] w-full max-w-[250px]">
                <PieChart>
                  <ChartTooltip cursor={false} content={<ChartTooltipContent nameKey="sev" hideLabel />} />
                  <Pie data={stats.donutData} dataKey="n" nameKey="sev" innerRadius={60} strokeWidth={5}>
                    <Label
                      content={({ viewBox }) => {
                        if (viewBox && "cx" in viewBox && "cy" in viewBox) {
                          return (
                            <text x={viewBox.cx} y={viewBox.cy} textAnchor="middle" dominantBaseline="middle">
                              <tspan x={viewBox.cx} y={viewBox.cy} className="fill-foreground text-3xl font-bold">
                                {stats.total.toLocaleString()}
                              </tspan>
                              <tspan x={viewBox.cx} y={(viewBox.cy || 0) + 24} className="fill-muted-foreground">
                                Findings
                              </tspan>
                            </text>
                          );
                        }
                      }}
                    />
                  </Pie>
                </PieChart>
              </ChartContainer>
            </CardContent>
            <CardFooter className="flex-col gap-2 text-sm">
              <div className="flex items-center gap-2 font-medium leading-none">
                {stats.critical} critical · {stats.high} high need attention <ShieldAlert className="h-4 w-4" />
              </div>
              <div className="leading-none text-muted-foreground">
                {stats.open} open · {stats.confirmed} confirmed across {stats.total} findings
              </div>
            </CardFooter>
          </Card>

          {/* Findings by Category — donut; breakdown on hover (no legend) */}
          <Card className="flex flex-col">
            <CardHeader className="items-center pb-0">
              <CardTitle>Findings by Category</CardTitle>
              <CardDescription className="text-xs">{stats.categoryData.length} vuln classes</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col items-center justify-center pb-4">
              <ChartContainer config={catConfig} className="mx-auto h-[196px] w-full max-w-[196px]">
                <PieChart>
                  <ChartTooltip cursor={false} content={<ChartTooltipContent nameKey="category" hideLabel />} />
                  <Pie data={stats.categoryData} dataKey="n" nameKey="category" innerRadius={56} strokeWidth={5}>
                    <Label
                      content={({ viewBox }) => {
                        if (viewBox && "cx" in viewBox && "cy" in viewBox) {
                          return (
                            <text x={viewBox.cx} y={viewBox.cy} textAnchor="middle" dominantBaseline="middle">
                              <tspan x={viewBox.cx} y={viewBox.cy} className="fill-foreground text-3xl font-bold">
                                {stats.total.toLocaleString()}
                              </tspan>
                              <tspan x={viewBox.cx} y={(viewBox.cy || 0) + 24} className="fill-muted-foreground">
                                Findings
                              </tspan>
                            </text>
                          );
                        }
                      }}
                    />
                  </Pie>
                </PieChart>
              </ChartContainer>
            </CardContent>
          </Card>
        </div>

        {/* Right column: surface + top affected assets */}
        <div className="flex min-w-0 flex-col gap-4">
          {/* Findings by Surface — dashboard-1 "Revenue by Channel" stacked bar */}
          <div className="flex min-w-0 flex-col rounded-xl border bg-card">
            <div className="flex h-14 items-center justify-between border-b px-4 sm:px-5">
              <div className="flex items-center gap-2.5">
                <Button variant="outline" size="icon" className="size-8" aria-label="Findings by Surface">
                  <BarChart3 className="size-[18px] text-muted-foreground" aria-hidden="true" />
                </Button>
                <h2 className="text-sm font-medium sm:text-base">Findings by Surface</h2>
              </div>
            </div>
            <div className="flex flex-col gap-2 p-4 sm:p-5">
              <div className="flex flex-wrap items-center gap-3 sm:gap-5">
                {severities.map((se) => (
                  <div key={se.value} className="flex items-center gap-1.5">
                    <div className="size-2.5 rounded-full" style={{ backgroundColor: sevColor[se.value] }} />
                    <span className="text-[10px] text-muted-foreground sm:text-xs">{se.label}</span>
                  </div>
                ))}
              </div>
              <div className="h-[196px] w-full min-w-0">
                <ChartContainer config={barConfig} className="h-full w-full">
                  <BarChart layout="vertical" data={stats.bySurface} barSize={24} margin={{ top: 0, right: 8, bottom: 0, left: -8 }}>
                    <XAxis type="number" axisLine={false} tickLine={false} tick={{ fontSize: 10 }} allowDecimals={false} />
                    <YAxis type="category" dataKey="surface" axisLine={false} tickLine={false} tick={{ fontSize: 11 }} width={64} />
                    <ChartTooltip content={<ChartTooltipContent />} cursor={{ fillOpacity: 0.06 }} />
                    {severities.map((se, i) => (
                      <Bar
                        key={se.value}
                        dataKey={se.value}
                        stackId="sev"
                        fill={sevColor[se.value]}
                        radius={i === 0 ? [4, 0, 0, 4] : i === severities.length - 1 ? [0, 4, 4, 0] : [0, 0, 0, 0]}
                      />
                    ))}
                  </BarChart>
                </ChartContainer>
              </div>
            </div>
          </div>

          {/* Top affected assets */}
          <RankCard title="Top affected assets" icon={ServerCog} rows={stats.topAssets} width={150} />
        </div>
      </div>
    </div>
  );
}
