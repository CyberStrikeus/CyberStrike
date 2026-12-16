"use client";

import {
  ArrowRightLeft,
  FolderKanban,
  Globe,
  MoreHorizontal,
  Network,
  Plus,
  Search,
  ShieldCheck,
  ShieldX,
  Target as TargetIcon,
  Trash2,
  Upload,
} from "lucide-react";
import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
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

import { useWorkspace } from "./workspace";
import { AddTargetDialog } from "./add-target";
import { type Kind, inferKind, kinds } from "./scope";
import { toast } from "sonner";
import { pickTextFile } from "@/lib/pick-file";

const kindIcon: Record<Kind, React.ElementType> = {
  Domain: Globe,
  Wildcard: Globe,
  IP: Network,
  CIDR: Network,
  URL: Globe,
};

export function CyberStrikeTargets() {
  const { id: project, name, scope, addTarget, toggleTarget, removeTarget } = useWorkspace();

  // Import a scope list from a file — native file dialog in the desktop app, a browser
  // file input on the web. One target per line (commas also split); blanks and #comments
  // are skipped and values already in scope are deduped.
  function importTargets() {
    pickTextFile({ extensions: ["txt", "csv", "list", "scope"] }).then((picked) => {
      if (!picked) return;
      const existing = new Set(scope(project).map((t) => t.value));
      const values = [
        ...new Set(
          picked.text
            .split(/[\r\n,]+/)
            .map((s) => s.trim())
            .filter((s) => s && !s.startsWith("#") && !existing.has(s)),
        ),
      ];
      values.forEach((value) =>
        addTarget(project, {
          value,
          kind: inferKind(value),
          scope: "in",
          source: "import",
          findings: 0,
          lastSeen: "just now",
        }),
      );
      toast.success(
        values.length ? `Imported ${values.length} target${values.length > 1 ? "s" : ""}` : "No new targets found",
        { description: picked.name },
      );
    });
  }
  const rows = scope(project);

  const [tab, setTab] = React.useState<"all" | "in" | "out">("all");
  const [q, setQ] = React.useState("");
  const [kind, setKind] = React.useState<string>("all");
  const [open, setOpen] = React.useState(false);

  const filtered = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter(
      (t) =>
        (tab === "all" || t.scope === tab) &&
        (kind === "all" || t.kind === kind) &&
        (needle === "" || t.value.toLowerCase().includes(needle)),
    );
  }, [rows, tab, q, kind]);

  const inScope = rows.filter((t) => t.scope === "in").length;
  const outScope = rows.filter((t) => t.scope === "out").length;
  const ranges = rows.filter((t) => t.kind === "CIDR" || t.kind === "IP").length;
  const wildcards = rows.filter((t) => t.kind === "Wildcard").length;

  const summary = [
    { label: "In scope", value: inScope, icon: ShieldCheck, tone: "text-emerald-500" },
    { label: "Out of scope", value: outScope, icon: ShieldX, tone: "text-muted-foreground" },
    { label: "IP ranges / hosts", value: ranges, icon: Network, tone: "text-sky-500" },
    { label: "Wildcards", value: wildcards, icon: Globe, tone: "text-violet-500" },
  ];

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <FolderKanban className="size-3.5" />
            {name(project)} · {rows.length} targets
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">Targets / Scope</h1>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" className="gap-1.5" onClick={importTargets}>
            <Upload className="size-4" /> Import
          </Button>
          <Button size="sm" className="gap-1.5" onClick={() => setOpen(true)}>
            <Plus className="size-4" /> Add target
          </Button>
        </div>
      </div>

      {/* Summary tiles */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {summary.map((s) => (
          <div key={s.label} className="flex items-center gap-3 rounded-xl border bg-card p-4">
            <div className="flex size-9 items-center justify-center rounded-lg border bg-muted/40">
              <s.icon className={cn("size-4", s.tone)} />
            </div>
            <div className="leading-tight">
              <div className="text-xl font-semibold tabular-nums">{s.value}</div>
              <div className="text-xs text-muted-foreground">{s.label}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Table card */}
      <div className="flex flex-col rounded-xl border bg-card">
        <div className="flex flex-col gap-3 p-3 lg:flex-row lg:items-center lg:justify-between">
          <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
            <TabsList>
              <TabsTrigger value="all">All</TabsTrigger>
              <TabsTrigger value="in">In scope</TabsTrigger>
              <TabsTrigger value="out">Out of scope</TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search targets"
                className="h-9 w-full rounded-lg pl-9 sm:w-[220px]"
              />
            </div>
            <Select value={kind} onValueChange={setKind}>
              <SelectTrigger className="h-9 w-[140px] rounded-lg">
                <SelectValue placeholder="Type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                {kinds.map((k) => (
                  <SelectItem key={k} value={k}>{k}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="hidden text-xs tabular-nums text-muted-foreground sm:inline">
              {filtered.length} / {rows.length}
            </span>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 p-12 text-center">
            <div className="flex size-12 items-center justify-center rounded-full bg-muted">
              <TargetIcon className="size-5 text-muted-foreground" />
            </div>
            <div className="space-y-1">
              <p className="font-medium">No targets {rows.length === 0 ? `in ${name(project)}` : "match"}</p>
              <p className="text-sm text-muted-foreground">
                Add a domain, wildcard, IP or range to define this project&apos;s scope.
              </p>
            </div>
            <Button size="sm" className="gap-1.5" onClick={() => setOpen(true)}>
              <Plus className="size-4" /> Add target
            </Button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead>Target</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Scope</TableHead>
                  <TableHead className="hidden md:table-cell">Source</TableHead>
                  <TableHead className="text-right">Findings</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">Last seen</TableHead>
                  <TableHead className="w-[40px]" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((t) => {
                  const Icon = kindIcon[t.kind];
                  return (
                    <TableRow key={t.value}>
                      <TableCell>
                        <div className="flex items-center gap-2.5">
                          <Icon className="size-4 shrink-0 text-muted-foreground" />
                          <span className="font-mono text-sm">{t.value}</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="font-normal">{t.kind}</Badge>
                      </TableCell>
                      <TableCell>
                        {t.scope === "in" ? (
                          <Badge className="gap-1 border-transparent bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                            <ShieldCheck className="size-3" /> In scope
                          </Badge>
                        ) : (
                          <Badge variant="secondary" className="gap-1 text-muted-foreground">
                            <ShieldX className="size-3" /> Out
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="hidden text-sm text-muted-foreground md:table-cell">{t.source}</TableCell>
                      <TableCell className="text-right text-sm tabular-nums">
                        {t.findings > 0 ? t.findings : <span className="text-muted-foreground">—</span>}
                      </TableCell>
                      <TableCell className="hidden text-right text-xs text-muted-foreground sm:table-cell">{t.lastSeen}</TableCell>
                      <TableCell>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="size-8 text-muted-foreground">
                              <MoreHorizontal className="size-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => toggleTarget(project, t.value)}>
                              <ArrowRightLeft className="mr-2 size-4" />
                              {t.scope === "in" ? "Mark out of scope" : "Mark in scope"}
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => removeTarget(project, t.value)} className="text-destructive">
                              <Trash2 className="mr-2 size-4" /> Remove
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      {/* Shared add-target dialog */}
      <AddTargetDialog open={open} onOpenChange={setOpen} project={project} />
    </div>
  );
}
