"use client";

import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bot,
  CalendarClock,
  ChevronRight,
  Copy,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  Search,
  Trash2,
  Workflow as WorkflowIcon,
} from "lucide-react";
import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import { baseAgents } from "./agents";

const agentMeta = Object.fromEntries(baseAgents.map((a) => [a.name, { type: a.type, role: a.role }]));
const agentNames = baseAgents.map((a) => a.name);

// Built-in WSTG methodology — mirrored 1:1 from src/methodology/phase.ts (the real engine).
type Phase = {
  name: string;
  prerequisites: string[];
  tags: string[];
  minDeliverables: number;
  vrt: string[];
  appliesTo: string[];
  agents: string[];
};
const methodologyPhases: Phase[] = [
  { name: "Scope Analysis & Attack Surface Discovery", prerequisites: [], tags: ["scope-analysis", "scope", "attack-surface"], minDeliverables: 1, vrt: [], appliesTo: ["wildcard", "single", "cidr", "mobile"], agents: ["explore", "cyberstrike"] },
  { name: "Passive Reconnaissance", prerequisites: ["Scope Analysis & Attack Surface Discovery"], tags: ["passive-recon", "subdomain", "osint", "recon"], minDeliverables: 1, vrt: [], appliesTo: ["wildcard", "single"], agents: ["explore"] },
  { name: "Active Reconnaissance & Enumeration", prerequisites: ["Passive Reconnaissance"], tags: ["active-recon", "live-host", "port-scan", "crawl"], minDeliverables: 1, vrt: [], appliesTo: ["wildcard", "single"], agents: ["explore", "wstg-agent"] },
  { name: "Technology Profiling", prerequisites: ["Active Reconnaissance & Enumeration"], tags: ["technology", "tech-profile", "framework", "stack"], minDeliverables: 1, vrt: ["Known CVE", "Framework Vuln"], appliesTo: ["wildcard", "single"], agents: ["explore", "wstg-agent"] },
  { name: "Authentication Testing", prerequisites: ["Technology Profiling"], tags: ["auth-testing", "authentication", "login", "signup"], minDeliverables: 1, vrt: ["Auth Bypass", "Default Creds"], appliesTo: ["wildcard", "single"], agents: ["wstg-agent"] },
  { name: "Session Management Testing", prerequisites: ["Authentication Testing"], tags: ["session-testing", "session", "cookie", "token"], minDeliverables: 1, vrt: ["Info Disclosure"], appliesTo: ["wildcard", "single"], agents: ["wstg-agent"] },
  { name: "Authorization & Access Control Testing", prerequisites: ["Session Management Testing"], tags: ["authz-testing", "authorization", "idor", "bac", "privesc", "access-map"], minDeliverables: 1, vrt: ["IDOR", "Privilege Escalation", "Auth Bypass", "CORS"], appliesTo: ["wildcard", "single"], agents: ["wstg-agent"] },
  { name: "Input Validation Testing", prerequisites: ["Technology Profiling"], tags: ["input-validation", "xss", "sqli", "ssti", "injection"], minDeliverables: 1, vrt: ["SQLi", "XSS", "SSTI", "Command Injection", "SSRF"], appliesTo: ["wildcard", "single"], agents: ["wstg-agent"] },
  { name: "Business Logic Testing", prerequisites: ["Authorization & Access Control Testing", "Input Validation Testing"], tags: ["business-logic", "race-condition", "logic-flaw"], minDeliverables: 0, vrt: ["Race Condition", "Chain Test"], appliesTo: ["wildcard", "single"], agents: ["wstg-agent"] },
  { name: "Data Protection Testing", prerequisites: ["Technology Profiling"], tags: ["data-protection", "sensitive-data", "encryption", "tls"], minDeliverables: 0, vrt: ["Info Disclosure"], appliesTo: ["wildcard", "single"], agents: ["wstg-agent", "explore"] },
  { name: "API Security Testing", prerequisites: ["Technology Profiling"], tags: ["api-security", "api-testing", "graphql", "rest"], minDeliverables: 0, vrt: ["IDOR", "Auth Bypass", "SSRF", "Info Disclosure"], appliesTo: ["wildcard", "single"], agents: ["wstg-agent"] },
  { name: "Infrastructure Testing", prerequisites: ["Active Reconnaissance & Enumeration"], tags: ["infrastructure", "cloud", "network", "dns"], minDeliverables: 0, vrt: ["Config Manipulation", "Default Creds", "Cloud Misconfig", "Public Storage", "Missing Encryption", "Logging Gap", "Network Exposure", "Metadata Exposure"], appliesTo: ["wildcard", "cidr"], agents: ["cloud-security", "internal-network"] },
  { name: "Reporting & Validation", prerequisites: ["Authentication Testing", "Authorization & Access Control Testing", "Input Validation Testing", "Business Logic Testing"], tags: ["reporting", "report"], minDeliverables: 0, vrt: [], appliesTo: ["wildcard", "single", "cidr", "mobile"], agents: ["cyberstrike"] },
];
const realAgentRole: Record<string, string> = {
  cyberstrike: "Primary orchestrator — scope, dispatch, reporting",
  explore: "Recon & enumeration specialist",
  "wstg-agent": "WSTG web-testing specialist (per-class tests)",
  "cloud-security": "Cloud posture & misconfiguration",
  "internal-network": "Internal network / infrastructure",
};

// The real WSTG vuln-class modules the single wstg-agent specializes with — mirrored from
// src/agent/prompt/vuln/*. These are the "WSTG sub-agents" (per-class specializations).
const WSTG_MODULES: { key: string; label: string }[] = [
  { key: "authn", label: "Authentication" },
  { key: "web-authentication", label: "Auth (WSTG)" },
  { key: "web-session-mgmt", label: "Session mgmt" },
  { key: "authz", label: "Authorization" },
  { key: "web-authorization", label: "Authz (WSTG)" },
  { key: "idor", label: "IDOR / BOLA" },
  { key: "mass-assignment", label: "Mass assignment" },
  { key: "injection", label: "Injection" },
  { key: "web-input-validation", label: "Input validation" },
  { key: "ssrf", label: "SSRF" },
  { key: "file-attacks", label: "File attacks" },
  { key: "business-logic", label: "Business logic" },
  { key: "misconfig", label: "Misconfiguration" },
  { key: "llm", label: "LLM / AI" },
];
const phaseModules: Record<string, string[]> = {
  "Technology Profiling": ["misconfig"],
  "Authentication Testing": ["authn", "web-authentication"],
  "Session Management Testing": ["web-session-mgmt"],
  "Authorization & Access Control Testing": ["authz", "web-authorization", "idor", "mass-assignment"],
  "Input Validation Testing": ["injection", "web-input-validation", "ssrf", "file-attacks", "llm"],
  "Business Logic Testing": ["business-logic"],
  "Data Protection Testing": ["misconfig"],
  "API Security Testing": ["ssrf", "mass-assignment", "idor"],
  "Infrastructure Testing": ["misconfig"],
};

type Trigger = "manual" | "chat" | "scheduled";
type Tier = "Free" | "Pro" | "Enterprise";
type WF = {
  id: string;
  name: string;
  desc: string;
  category: string;
  steps: string[];
  trigger: Trigger;
  tier: Tier;
  status: "Active" | "Draft";
  builtin?: boolean; // built-in methodology engine (phase-based) — read-only
};

const CATEGORIES = ["Web", "Recon", "AD", "Cloud", "Intel", "Signals", "Custom"];
const tierTint: Record<Tier, string> = {
  Free: "border-transparent bg-muted text-muted-foreground",
  Pro: "border-transparent bg-amber-500/15 text-amber-600 dark:text-amber-400",
  Enterprise: "border-transparent bg-violet-500/15 text-violet-500",
};
const triggerIcon: Record<Trigger, React.ElementType> = { manual: Play, chat: MessageSquare, scheduled: CalendarClock };

const seed: WF[] = [
  { id: "wstg", name: "WSTG Web Assessment", builtin: true, desc: "Built-in 13-phase WSTG methodology — prerequisite-gated phases dispatched to registry agents (src/methodology/phase.ts).", category: "Web", steps: ["explore", "cyberstrike", "wstg-agent", "cloud-security", "internal-network"], trigger: "chat", tier: "Pro", status: "Active" },
  { id: "recon-surface", name: "Recon → Attack Surface", desc: "Enumerate the external footprint and build the attack-surface graph.", category: "Recon", steps: ["explore"], trigger: "manual", tier: "Free", status: "Active" },
  { id: "ad-path", name: "AD Attack Path", desc: "Map Active Directory, find privilege paths, verify, report.", category: "AD", steps: ["internal-network", "triage", "cyberstrike"], trigger: "manual", tier: "Pro", status: "Active" },
  { id: "cloud", name: "Cloud Posture Review", desc: "IAM, storage and posture audit across cloud accounts with a written report.", category: "Cloud", steps: ["cloud-security", "triage", "cyberstrike"], trigger: "manual", tier: "Pro", status: "Active" },
  { id: "access-sweep", name: "Access-control Sweep", desc: "Example custom pipeline — sequence WSTG web modules, then verify the hits.", category: "Web", steps: ["idor", "web-authorization", "authz", "triage"], trigger: "manual", tier: "Pro", status: "Active" },
  { id: "injection-deep", name: "Injection Deep-dive", desc: "Example custom pipeline built from injection-class modules, then triage.", category: "Web", steps: ["injection", "web-input-validation", "ssrf", "triage"], trigger: "manual", tier: "Pro", status: "Draft" },
];

const blank = (): WF => ({ id: `wf-${Date.now()}`, name: "", desc: "", category: "Custom", steps: [agentNames[0]], trigger: "manual", tier: "Free", status: "Draft" });

export function CyberStrikeWorkflows() {
  const [list, setList] = React.useState<WF[]>(seed);
  const [q, setQ] = React.useState("");
  const [category, setCategory] = React.useState("all");
  const [sel, setSel] = React.useState<WF | null>(null); // view detail
  const [edit, setEdit] = React.useState<WF | null>(null); // builder draft

  const categories = Array.from(new Set(list.map((w) => w.category)));
  const rows = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    return list.filter((w) => {
      if (category !== "all" && w.category !== category) return false;
      if (needle && ![w.name, w.desc, w.category, ...w.steps].join(" ").toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [list, q, category]);

  function saveDraft() {
    if (!edit || !edit.name.trim()) return;
    setList((l) => (l.some((w) => w.id === edit.id) ? l.map((w) => (w.id === edit.id ? edit : w)) : [edit, ...l]));
    setEdit(null);
  }
  function remove(id: string) {
    setList((l) => l.filter((w) => w.id !== id));
    setSel(null);
  }
  function duplicate(w: WF) {
    setList((l) => [{ ...w, id: `wf-${Date.now()}`, name: `${w.name} (copy)`, status: "Draft" }, ...l]);
    setSel(null);
  }

  // step editing helpers (on the draft)
  const setSteps = (fn: (s: string[]) => string[]) => setEdit((d) => (d ? { ...d, steps: fn(d.steps) } : d));
  const move = (i: number, dir: -1 | 1) =>
    setSteps((s) => {
      const j = i + dir;
      if (j < 0 || j >= s.length) return s;
      const n = [...s];
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <WorkflowIcon className="size-3.5" /> Platform · pipelines
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">Workflows</h1>
        </div>
        <Button size="sm" className="gap-1.5" onClick={() => setEdit(blank())}>
          <Plus className="size-4" /> New workflow
        </Button>
      </div>

      <p className="max-w-3xl text-sm text-muted-foreground">
        Build and manage multi-agent pipelines. Each step dispatches an agent from the registry; the orchestrator runs
        them in order. Create your own in a few clicks, edit the presets, or let CyberStrike pick one from your chat.
      </p>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search workflows…" className="h-9 w-full rounded-lg pl-9 sm:w-[240px]" />
        </div>
        <Select value={category} onValueChange={setCategory}>
          <SelectTrigger className="h-9 w-[150px] rounded-lg"><SelectValue placeholder="Category" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All categories</SelectItem>
            {categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
          </SelectContent>
        </Select>
        <span className="text-xs tabular-nums text-muted-foreground">{rows.length} workflows</span>
      </div>

      {/* Grid */}
      <div className="grid gap-4 lg:grid-cols-2">
        {rows.map((w) => {
          const Trig = triggerIcon[w.trigger];
          return (
            <div key={w.id} className="flex flex-col gap-3 rounded-xl border bg-card p-5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{w.name}</span>
                    <Badge variant="outline" className="font-normal">{w.category}</Badge>
                    {w.builtin && <Badge variant="outline" className="border-emerald-500/30 font-normal text-emerald-500">built-in</Badge>}
                    {w.status === "Draft" && <Badge variant="outline" className="border-sky-500/30 font-normal text-sky-500">draft</Badge>}
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{w.desc || "No description."}</p>
                </div>
                <Badge className={cn("shrink-0", tierTint[w.tier])}>{w.tier}</Badge>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {w.steps.map((s, i) => (
                  <React.Fragment key={`${s}-${i}`}>
                    <span className="flex items-center gap-1.5 rounded-md border bg-muted/40 px-2 py-1 text-xs">
                      <Bot className="size-3 text-muted-foreground" />{s}
                    </span>
                    {i < w.steps.length - 1 && <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />}
                  </React.Fragment>
                ))}
              </div>

              <div className="mt-auto flex items-center justify-between">
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1.5"><Trig className="size-3.5" /> {w.trigger}</span>
                  <span>{w.builtin ? "13 phases" : `${w.steps.length} steps`}</span>
                </div>
                <div className="flex items-center gap-1">
                  {!w.builtin && (
                    <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => setEdit({ ...w })}>
                      <Pencil className="size-3.5" /> Edit
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs text-muted-foreground" onClick={() => setSel(w)}>
                    Details <ChevronRight className="size-3.5" />
                  </Button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Detail sheet */}
      <Sheet open={!!sel} onOpenChange={(o) => !o && setSel(null)}>
        <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          {sel && (
            <>
              <SheetHeader className="border-b p-5">
                <SheetTitle className="flex items-center gap-2"><WorkflowIcon className="size-4 text-muted-foreground" /> {sel.name}</SheetTitle>
                <SheetDescription>{sel.desc}</SheetDescription>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Badge variant="outline" className="font-normal">{sel.category}</Badge>
                  <Badge className={cn(tierTint[sel.tier])}>{sel.tier}</Badge>
                  <Badge variant="secondary" className="gap-1 font-normal capitalize">
                    {React.createElement(triggerIcon[sel.trigger], { className: "size-3" })} {sel.trigger}
                  </Badge>
                </div>
              </SheetHeader>
              <div className="flex-1 overflow-y-auto p-5">
                {sel.builtin ? (
                  <>
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Methodology · 13 phases</span>
                      <span className="font-mono text-[11px] text-muted-foreground">src/methodology/phase.ts</span>
                    </div>
                    <p className="mb-4 text-xs text-muted-foreground">
                      The real engine: prerequisite-gated phases. Each phase must meet its deliverable gate before the
                      next unlocks; the orchestrator dispatches the registry agents listed per phase.
                    </p>

                    <div className="mb-4 rounded-lg border bg-muted/30 p-3">
                      <div className="mb-1 flex items-center gap-2 text-xs font-medium">
                        <Bot className="size-3.5 text-muted-foreground" /> wstg-agent · WSTG test modules ({WSTG_MODULES.length})
                      </div>
                      <p className="mb-2 text-[11px] text-muted-foreground">
                        Web testing is one registry agent that specializes per phase via these vuln-class modules
                        (src/agent/prompt/vuln/) — not 14 separate agents. These are the WSTG sub-specializations.
                      </p>
                      <div className="flex flex-wrap gap-1">
                        {WSTG_MODULES.map((m) => (
                          <span key={m.key} className="rounded-md border bg-background px-1.5 py-0.5 text-[11px]">
                            {m.label} <span className="font-mono text-[10px] text-muted-foreground">{m.key}</span>
                          </span>
                        ))}
                      </div>
                    </div>

                    <ol className="relative flex flex-col gap-0">
                      {methodologyPhases.map((ph, i) => (
                        <li key={ph.name} className="relative flex gap-3 pb-5 last:pb-0">
                          {i < methodologyPhases.length - 1 && <span className="absolute left-[11px] top-7 h-[calc(100%-1rem)] w-px bg-border" />}
                          <span className="z-10 flex size-6 shrink-0 items-center justify-center rounded-full border bg-background text-xs font-medium">{i + 1}</span>
                          <div className="min-w-0 pt-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-medium">{ph.name}</span>
                              <Badge variant={ph.minDeliverables > 0 ? "secondary" : "outline"} className="font-normal">
                                {ph.minDeliverables > 0 ? `≥${ph.minDeliverables} deliverable` : "optional"}
                              </Badge>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5">
                              {ph.agents.map((a) => (
                                <span key={a} className="flex items-center gap-1 rounded-md border bg-muted/40 px-1.5 py-0.5 font-mono text-[11px]">
                                  <Bot className="size-3 text-muted-foreground" />{a}
                                </span>
                              ))}
                            </div>
                            {(phaseModules[ph.name] ?? []).length > 0 && (
                              <div className="mt-1 flex flex-wrap items-center gap-1">
                                <span className="text-[10px] text-muted-foreground">modules:</span>
                                {phaseModules[ph.name].map((k) => (
                                  <span key={k} className="rounded border bg-background px-1 py-0.5 font-mono text-[10px] text-muted-foreground">{k}</span>
                                ))}
                              </div>
                            )}
                            {ph.prerequisites.length > 0 && (
                              <p className="mt-1 text-[11px] text-muted-foreground">needs: {ph.prerequisites.join(" · ")}</p>
                            )}
                            {ph.vrt.length > 0 && <p className="mt-0.5 text-[11px] text-muted-foreground">finds: {ph.vrt.join(", ")}</p>}
                          </div>
                        </li>
                      ))}
                    </ol>
                  </>
                ) : (
                  <>
                    <div className="mb-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">Pipeline · {sel.steps.length} steps</div>
                    <ol className="relative flex flex-col gap-0">
                      {sel.steps.map((s, i) => {
                        const meta = agentMeta[s];
                        return (
                          <li key={`${s}-${i}`} className="relative flex gap-3 pb-5 last:pb-0">
                            {i < sel.steps.length - 1 && <span className="absolute left-[11px] top-7 h-[calc(100%-1rem)] w-px bg-border" />}
                            <span className="z-10 flex size-6 shrink-0 items-center justify-center rounded-full border bg-background text-xs font-medium">{i + 1}</span>
                            <div className="min-w-0 pt-0.5">
                              <div className="flex items-center gap-2">
                                <span className="font-medium">{s}</span>
                                {meta && <Badge variant="outline" className="font-normal">{meta.type}</Badge>}
                              </div>
                              {meta && <p className="text-sm text-muted-foreground">{meta.role}</p>}
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                  </>
                )}
              </div>
              <SheetFooter className="flex-row items-center justify-between gap-2 border-t p-4">
                {sel.builtin ? (
                  <>
                    <span className="text-xs text-muted-foreground">Built-in · read-only</span>
                    <div className="flex gap-2">
                      <Button variant="outline" onClick={() => setSel(null)}>Close</Button>
                      <Button className="gap-1.5"><Play className="size-4" /> Run</Button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex gap-1">
                      <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => duplicate(sel)}><Copy className="size-4" /> Duplicate</Button>
                      <Button variant="ghost" size="sm" className="gap-1.5 text-destructive" onClick={() => remove(sel.id)}><Trash2 className="size-4" /> Delete</Button>
                    </div>
                    <div className="flex gap-2">
                      <Button variant="outline" onClick={() => { setEdit({ ...sel }); setSel(null); }}><Pencil className="mr-1.5 size-4" /> Edit</Button>
                      <Button className="gap-1.5"><Play className="size-4" /> Run</Button>
                    </div>
                  </>
                )}
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Builder sheet */}
      <Sheet open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
          {edit && (
            <>
              <SheetHeader className="border-b p-5">
                <SheetTitle>{list.some((w) => w.id === edit.id) ? "Edit workflow" : "New workflow"}</SheetTitle>
                <SheetDescription>Compose an ordered pipeline of agents. Reorder, add or remove steps.</SheetDescription>
              </SheetHeader>

              <div className="flex-1 space-y-5 overflow-y-auto p-5">
                <div className="grid gap-1.5">
                  <Label htmlFor="wf-name">Name</Label>
                  <Input id="wf-name" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="e.g. API Security Sweep" autoFocus />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="wf-desc">Description</Label>
                  <Textarea id="wf-desc" value={edit.desc} onChange={(e) => setEdit({ ...edit, desc: e.target.value })} className="min-h-[60px] text-sm" />
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div className="grid gap-1.5">
                    <Label>Category</Label>
                    <Select value={edit.category} onValueChange={(v) => setEdit({ ...edit, category: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Trigger</Label>
                    <Select value={edit.trigger} onValueChange={(v) => setEdit({ ...edit, trigger: v as Trigger })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="manual">Manual</SelectItem>
                        <SelectItem value="chat">Chat</SelectItem>
                        <SelectItem value="scheduled">Scheduled</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Tier</Label>
                    <Select value={edit.tier} onValueChange={(v) => setEdit({ ...edit, tier: v as Tier })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Free">Free</SelectItem>
                        <SelectItem value="Pro">Pro</SelectItem>
                        <SelectItem value="Enterprise">Enterprise</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid gap-2">
                  <div className="flex items-center justify-between">
                    <Label>Steps · {edit.steps.length}</Label>
                    <Button variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => setSteps((s) => [...s, agentNames[0]])}>
                      <Plus className="size-3.5" /> Add step
                    </Button>
                  </div>
                  <div className="flex flex-col gap-2">
                    {edit.steps.map((s, i) => (
                      <div key={i} className="flex items-center gap-2 rounded-lg border p-2">
                        <span className="flex size-6 shrink-0 items-center justify-center rounded-full border bg-background text-xs font-medium">{i + 1}</span>
                        <Select value={s} onValueChange={(v) => setSteps((st) => st.map((x, idx) => (idx === i ? v : x)))}>
                          <SelectTrigger className="h-8 flex-1"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {agentNames.map((n) => <SelectItem key={n} value={n}>{n}</SelectItem>)}
                          </SelectContent>
                        </Select>
                        <Button variant="ghost" size="icon" className="size-7" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up"><ArrowUp className="size-4" /></Button>
                        <Button variant="ghost" size="icon" className="size-7" onClick={() => move(i, 1)} disabled={i === edit.steps.length - 1} aria-label="Move down"><ArrowDown className="size-4" /></Button>
                        <Button variant="ghost" size="icon" className="size-7 text-muted-foreground" onClick={() => setSteps((st) => st.filter((_, idx) => idx !== i))} disabled={edit.steps.length <= 1} aria-label="Remove"><Trash2 className="size-4" /></Button>
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Steps reference agents from the registry. Need a new one? Create it on the Agents screen with its
                    skills and tools — it appears here automatically.
                  </p>
                </div>
              </div>

              <SheetFooter className="flex-row justify-end gap-2 border-t p-4">
                <Button variant="outline" onClick={() => setEdit(null)}>Cancel</Button>
                <Button onClick={saveDraft} disabled={!edit.name.trim()}>Save workflow</Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
