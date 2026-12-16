"use client";

import {
  ChevronDown,
  Ellipsis,
  RotateCw,
  Search,
  Settings2,
  ShieldCheck,
  SquareArrowOutUpRight,
} from "lucide-react";
import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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

import {
  categories,
  type Finding,
  type Sev,
  sevMeta,
  type Status,
  severities,
  statuses,
  type Surface,
  surfaceMeta,
  surfaces,
} from "./data";

type FindingTab = "all" | "open" | "confirmed";
type SortKey = "sev" | "title" | "surface" | "asset" | "category" | "status" | "cvss" | "age";
type SortDirection = "asc" | "desc";
type ColumnKey = "sev" | "finding" | "surface" | "asset" | "category" | "status" | "cvss" | "age";

const columnLabels: Record<ColumnKey, string> = {
  sev: "Severity",
  finding: "Finding",
  surface: "Surface",
  asset: "Asset",
  category: "Category",
  status: "Status",
  cvss: "CVSS",
  age: "Age",
};
const columnKeys = Object.keys(columnLabels) as ColumnKey[];
const defaultVisible: Record<ColumnKey, boolean> = {
  sev: true, finding: true, surface: true, asset: true,
  category: true, status: true, cvss: true, age: true,
};

const sevBadge: Record<Sev, string> = {
  Critical: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
  High: "bg-orange-500/15 text-orange-600 dark:text-orange-400",
  Medium: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  Low: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
  Info: "bg-slate-500/15 text-slate-600 dark:text-slate-300",
};
const statusBadge: Record<Status, string> = {
  Open: "bg-slate-500/15 text-slate-600 dark:text-slate-300",
  Triaging: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  Confirmed: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
  Fixed: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  Retesting: "bg-blue-500/15 text-blue-600 dark:text-blue-400",
};

function SortHeader({
  label, active, direction, onClick, align,
}: {
  label: string;
  active: boolean;
  direction: SortDirection;
  onClick: () => void;
  align?: "end";
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground",
        align === "end" && "flex-row-reverse",
      )}
    >
      <span>{label}</span>
      <ChevronDown
        className={cn(
          "size-3 transition-transform",
          active ? "opacity-100" : "opacity-40",
          active && direction === "asc" && "rotate-180",
        )}
      />
    </button>
  );
}

function SevCell({ s }: { s: Sev }) {
  return (
    <Badge variant="secondary" className={cn("gap-1 font-medium", sevBadge[s])}>
      <span className="size-1.5 rounded-full bg-current" />
      {s}
    </Badge>
  );
}

function StatusCell({ s }: { s: Status }) {
  return (
    <Badge variant="secondary" className={cn("font-normal", statusBadge[s])}>
      {s}
    </Badge>
  );
}

function SurfaceCell({ s }: { s: Surface }) {
  return (
    <div className="inline-flex items-center gap-2 rounded-full border border-border/70 px-2.5 py-1 text-xs text-muted-foreground">
      <span className={cn("size-1.5 rounded-full", surfaceMeta[s].dot)} />
      <span>{s}</span>
    </div>
  );
}

function RowActions({ onView }: { onView: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-8 rounded-full text-muted-foreground"
          aria-label="Open actions"
          onClick={(e) => e.stopPropagation()}
        >
          <Ellipsis className="size-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuItem onClick={onView}>
          <SquareArrowOutUpRight className="size-4" /> View detail
        </DropdownMenuItem>
        <DropdownMenuItem>
          <ShieldCheck className="size-4" /> Mark confirmed
        </DropdownMenuItem>
        <DropdownMenuItem>
          <RotateCw className="size-4" /> Retest
        </DropdownMenuItem>
        <DropdownMenuItem>Open in session</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function MobileCard({ f, onView }: { f: Finding; onView: () => void }) {
  return (
    <article className="rounded-2xl border border-border/70 bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <button type="button" onClick={onView} className="min-w-0 text-left">
          <div className="flex items-center gap-2">
            {f.sev === "Critical" && <span className="size-2 rounded-full bg-rose-500" />}
            <span className="truncate text-base font-medium hover:underline">{f.title}</span>
          </div>
          <p className="mt-1 truncate font-mono text-xs text-muted-foreground">{f.endpoint}</p>
        </button>
        <RowActions onView={onView} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <SevCell s={f.sev} />
        <StatusCell s={f.status} />
        <SurfaceCell s={f.surface} />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
        <div className="flex flex-col gap-0.5">
          <span className="text-xs text-muted-foreground">Asset</span>
          <span className="truncate">{f.asset}</span>
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="text-xs text-muted-foreground">CVSS</span>
          <span className="font-semibold tabular-nums">{f.cvss.toFixed(1)}</span>
        </div>
      </div>
    </article>
  );
}

export function FindingsTable({
  data,
  onRowClick,
  activeId,
}: {
  data: Finding[];
  onRowClick: (f: Finding) => void;
  activeId?: string;
}) {
  const [tab, setTab] = React.useState<FindingTab>("all");
  const [search, setSearch] = React.useState("");
  const [surface, setSurface] = React.useState<string>("all");
  const [sev, setSev] = React.useState<string>("all");
  const [status, setStatus] = React.useState<string>("all");
  const [category, setCategory] = React.useState<string>("all");
  const [sortKey, setSortKey] = React.useState<SortKey>("cvss");
  const [sortDir, setSortDir] = React.useState<SortDirection>("desc");
  const [visible, setVisible] = React.useState<Record<ColumnKey, boolean>>(defaultVisible);

  const rows = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    const next = data.filter((f) => {
      const matchTab =
        tab === "all" ||
        (tab === "open" && f.status === "Open") ||
        (tab === "confirmed" && f.status === "Confirmed");
      const matchSearch =
        q.length === 0 ||
        [f.title, f.endpoint, f.asset, f.category, f.id, f.cwe]
          .join(" ").toLowerCase().includes(q);
      const matchSurface = surface === "all" || f.surface === surface;
      const matchSev = sev === "all" || f.sev === sev;
      const matchStatus = status === "all" || f.status === status;
      const matchCategory = category === "all" || f.category === category;
      return matchTab && matchSearch && matchSurface && matchSev && matchStatus && matchCategory;
    });

    next.sort((a, b) => {
      const m = sortDir === "asc" ? 1 : -1;
      if (sortKey === "cvss") return (a.cvss - b.cvss) * m;
      if (sortKey === "age") return (a.mins - b.mins) * m;
      if (sortKey === "sev") return (sevMeta[a.sev].order - sevMeta[b.sev].order) * m;
      if (sortKey === "title") return a.title.localeCompare(b.title) * m;
      return String(a[sortKey]).localeCompare(String(b[sortKey])) * m;
    });
    return next;
  }, [data, tab, search, surface, sev, status, category, sortKey, sortDir]);

  function handleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
      return;
    }
    setSortKey(key);
    setSortDir(key === "cvss" || key === "sev" ? "desc" : "asc");
  }

  const colSpan = columnKeys.filter((c) => visible[c]).length + 1;

  const selectCls = "h-10 rounded-lg";

  return (
    <div className="flex flex-col">
      {/* Tabs */}
      <Tabs value={tab} onValueChange={(v) => setTab(v as FindingTab)} className="pb-1">
        <div className="border-b">
          <TabsList className="h-auto bg-transparent p-0">
            {([["all", "All Findings"], ["open", "Open"], ["confirmed", "Confirmed"]] as const).map(
              ([v, label]) => (
                <TabsTrigger
                  key={v}
                  value={v}
                  className="rounded-none border-b-2 border-transparent px-4 pt-0 pb-3 text-sm first:pl-1 data-[state=active]:border-foreground data-[state=active]:bg-transparent data-[state=active]:shadow-none"
                >
                  {label}
                </TabsTrigger>
              ),
            )}
          </TabsList>
        </div>
      </Tabs>

      {/* Filter bar */}
      <div className="flex flex-col gap-4 pt-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              type="search"
              placeholder="Search findings"
              aria-label="Search findings"
              className="h-10 w-full rounded-lg pl-9 sm:w-[240px]"
            />
          </div>

          <Select value={surface} onValueChange={setSurface}>
            <SelectTrigger className={cn(selectCls, "w-[140px]")} aria-label="Filter by surface">
              <SelectValue placeholder="Surface" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All surfaces</SelectItem>
              {surfaces.map((o) => (
                <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={sev} onValueChange={setSev}>
            <SelectTrigger className={cn(selectCls, "w-[140px]")} aria-label="Filter by severity">
              <SelectValue placeholder="Severity" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All severities</SelectItem>
              {severities.map((o) => (
                <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className={cn(selectCls, "w-[140px]")} aria-label="Filter by status">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All status</SelectItem>
              {statuses.map((o) => (
                <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger className={cn(selectCls, "w-[160px]")} aria-label="Filter by category">
              <SelectValue placeholder="Category" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All categories</SelectItem>
              {categories.map((o) => (
                <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-3">
          <span className="hidden text-xs text-muted-foreground tabular-nums sm:inline">
            {rows.length} / {data.length}
          </span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="h-10 rounded-lg px-4">
                <Settings2 className="size-4" /> Manage Table
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {columnKeys.map((c) => (
                <DropdownMenuCheckboxItem
                  key={c}
                  checked={visible[c]}
                  onCheckedChange={(v) => setVisible((cur) => ({ ...cur, [c]: !!v }))}
                >
                  {columnLabels[c]}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Mobile cards */}
      <div className="flex flex-col gap-4 pt-4 md:hidden">
        {rows.length > 0 ? (
          rows.map((f) => <MobileCard key={f.id} f={f} onView={() => onRowClick(f)} />)
        ) : (
          <div className="flex min-h-40 items-center justify-center rounded-2xl border border-dashed border-border/70 text-center text-sm text-muted-foreground">
            No findings found.
          </div>
        )}
      </div>

      {/* Desktop table */}
      <div className="hidden overflow-x-auto pt-4 md:block">
        <Table className="min-w-[1040px]">
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              {visible.sev && (
                <TableHead>
                  <SortHeader label="Severity" active={sortKey === "sev"} direction={sortDir} onClick={() => handleSort("sev")} />
                </TableHead>
              )}
              {visible.finding && (
                <TableHead>
                  <SortHeader label="Finding" active={sortKey === "title"} direction={sortDir} onClick={() => handleSort("title")} />
                </TableHead>
              )}
              {visible.surface && (
                <TableHead>
                  <SortHeader label="Surface" active={sortKey === "surface"} direction={sortDir} onClick={() => handleSort("surface")} />
                </TableHead>
              )}
              {visible.asset && (
                <TableHead>
                  <SortHeader label="Asset" active={sortKey === "asset"} direction={sortDir} onClick={() => handleSort("asset")} />
                </TableHead>
              )}
              {visible.category && (
                <TableHead>
                  <SortHeader label="Category" active={sortKey === "category"} direction={sortDir} onClick={() => handleSort("category")} />
                </TableHead>
              )}
              {visible.status && (
                <TableHead>
                  <SortHeader label="Status" active={sortKey === "status"} direction={sortDir} onClick={() => handleSort("status")} />
                </TableHead>
              )}
              {visible.cvss && (
                <TableHead className="text-right">
                  <SortHeader label="CVSS" active={sortKey === "cvss"} direction={sortDir} onClick={() => handleSort("cvss")} align="end" />
                </TableHead>
              )}
              {visible.age && (
                <TableHead>
                  <SortHeader label="Age" active={sortKey === "age"} direction={sortDir} onClick={() => handleSort("age")} />
                </TableHead>
              )}
              <TableHead className="w-[48px]" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length > 0 ? (
              rows.map((f) => (
                <TableRow
                  key={f.id}
                  onClick={() => onRowClick(f)}
                  className={cn("cursor-pointer", activeId === f.id && "bg-muted/50")}
                >
                  {visible.sev && (
                    <TableCell><SevCell s={f.sev} /></TableCell>
                  )}
                  {visible.finding && (
                    <TableCell>
                      <div className="flex min-w-0 items-center gap-2">
                        {f.sev === "Critical" && <span className="size-2 shrink-0 rounded-full bg-rose-500" />}
                        <div className="flex min-w-0 flex-col">
                          <span className="flex min-w-0 items-center gap-2">
                            <span className="truncate text-sm font-medium">{f.title}</span>
                            {(f.sessions?.length ?? 0) > 1 && (
                              <Badge
                                variant="outline"
                                className="shrink-0 px-1.5 py-0 text-[10px] font-normal text-muted-foreground"
                                title={`Seen in ${f.sessions?.length} sessions: ${(f.sessions ?? []).join(", ")}`}
                              >
                                {f.sessions?.length} sessions
                              </Badge>
                            )}
                          </span>
                          <span className="truncate font-mono text-xs text-muted-foreground">{f.endpoint}</span>
                        </div>
                      </div>
                    </TableCell>
                  )}
                  {visible.surface && (
                    <TableCell><SurfaceCell s={f.surface} /></TableCell>
                  )}
                  {visible.asset && (
                    <TableCell className="text-sm text-muted-foreground">{f.asset}</TableCell>
                  )}
                  {visible.category && (
                    <TableCell>
                      <Badge variant="outline" className="font-normal text-muted-foreground">{f.category}</Badge>
                    </TableCell>
                  )}
                  {visible.status && (
                    <TableCell><StatusCell s={f.status} /></TableCell>
                  )}
                  {visible.cvss && (
                    <TableCell className="text-right text-sm font-semibold tabular-nums">{f.cvss.toFixed(1)}</TableCell>
                  )}
                  {visible.age && (
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{f.age}</TableCell>
                  )}
                  <TableCell>
                    <RowActions onView={() => onRowClick(f)} />
                  </TableCell>
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell colSpan={colSpan} className="h-24 text-center text-muted-foreground">
                  No findings found.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
