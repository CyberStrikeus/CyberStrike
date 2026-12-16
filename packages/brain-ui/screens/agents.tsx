"use client";

import {
  Bot,
  Boxes,
  Cloud,
  Globe,
  Info,
  ListChecks,
  MessageSquare,
  Network,
  Radar,
  Search,
  Shield,
  Workflow as WorkflowIcon,
  Wrench,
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
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

type AType = "Orchestrator" | "Recon" | "Web" | "Network" | "Cloud" | "Triage" | "General";
type Dispatch = "chat" | "workflow";
type Tier = "Free" | "Pro" | "Enterprise";
type Group = "core" | "wstg";

type Agent = {
  name: string; // real registry id (src/agent/agent.ts, phase.ts, prompt/vuln/*)
  role: string;
  type: AType;
  runner: string;
  dispatch: Dispatch[];
  tier: Tier;
  group: Group;
  parent?: string; // sub-agent of (e.g. wstg-agent)
  subs?: number;
  beta?: boolean;
  // editable runtime config
  model?: string;
  instructions?: string;
  concurrency?: number;
  enabled?: boolean;
  tools?: string[];
  skills?: string[];
};

const typeIcon: Record<AType, React.ElementType> = {
  Orchestrator: Shield, Recon: Radar, Web: Globe, Network: Network, Cloud: Cloud, Triage: ListChecks, General: Boxes,
};
const tierTint: Record<Tier, string> = {
  Free: "border-transparent bg-muted text-muted-foreground",
  Pro: "border-transparent bg-amber-500/15 text-amber-600 dark:text-amber-400",
  Enterprise: "border-transparent bg-violet-500/15 text-violet-500",
};

const MODELS = ["claude-opus-4-8", "claude-sonnet-5-5", "claude-haiku-5-5", "gpt-5.1", "gemini-3-pro"];
const RUNNERS = ["core", "hackbrowser", "recon0", "Winhook", "Vortex", "cloud"];
const TOOLS: Record<string, string> = {
  http_replay: "HTTP replay", browser: "Headless browser", crawl: "Crawler", port_scan: "Port scan",
  injection_test: "Injection test", access_probe: "Access probe", cloud_audit: "Cloud audit", bash: "Shell / bash",
  report_write: "Report writer", ldap_query: "LDAP / AD query",
};
const SKILLS = [
  "wstg-playbook", "idor-matrix", "injection-fuzzing", "ssrf-oob", "ad-attack-paths",
  "cloud-cis", "report-template", "dedup-triage", "recon0-pipeline", "jwt-analysis",
];

// ── REAL roster (src/agent/agent.ts + phase.ts) ──
const coreAgents: Agent[] = [
  { name: "explore", role: "Recon & enumeration specialist — crawl, subdomains, live hosts, endpoint/object/role graph.", type: "Recon", runner: "recon0", dispatch: ["chat", "workflow"], tier: "Free", group: "core", tools: ["crawl", "browser", "port_scan"], skills: ["recon0-pipeline"] },
  { name: "general", role: "General-purpose multi-step researcher — parallel units of work.", type: "General", runner: "core", dispatch: ["chat", "workflow"], tier: "Free", group: "core", tools: ["bash", "crawl"], skills: [] },
  { name: "triage", role: "Independently verifies each finding by replaying its HTTP evidence; scores CVSS, dedups, rejects unproven.", type: "Triage", runner: "core", dispatch: ["workflow"], tier: "Free", group: "core", tools: ["http_replay", "report_write"], skills: ["dedup-triage"] },
  { name: "cloud-security", role: "Cloud posture & misconfiguration (AWS/Azure/GCP) — IAM, storage, metadata/SSRF reachability.", type: "Cloud", runner: "cloud", dispatch: ["chat", "workflow"], tier: "Pro", group: "core", tools: ["cloud_audit", "bash"], skills: ["cloud-cis"] },
  { name: "internal-network", role: "Internal network & Active Directory — host discovery, SMB/RDP, AD attack paths.", type: "Network", runner: "Winhook", dispatch: ["workflow"], tier: "Pro", group: "core", tools: ["port_scan", "access_probe", "ldap_query", "bash"], skills: ["ad-attack-paths"] },
  { name: "wstg-agent", role: "WSTG web-testing specialist — selected per phase, runs the web modules below.", type: "Web", runner: "hackbrowser", dispatch: ["workflow"], tier: "Pro", group: "core", subs: 14, tools: ["http_replay", "browser", "crawl", "injection_test", "access_probe"], skills: ["wstg-playbook"] },
];

const wstgModule = (name: string, role: string, tier: Tier, tools: string[], skills: string[] = ["wstg-playbook"]): Agent => ({
  name, role, type: "Web", runner: "hackbrowser", dispatch: ["workflow"], tier, group: "wstg", parent: "wstg-agent", tools, skills,
});
const wstgModules: Agent[] = [
  wstgModule("authn", "Authentication testing (WSTG-ATHN) — login, signup, lockout, 2FA, password reset.", "Free", ["http_replay", "browser"]),
  wstgModule("web-authentication", "Credential handling — remember-me, default/weak creds, auth transport.", "Free", ["http_replay", "browser"]),
  wstgModule("web-session-mgmt", "Session management — cookie flags, fixation, token entropy, logout/timeout.", "Free", ["http_replay", "browser"]),
  wstgModule("authz", "Authorization logic — role matrix, privilege boundaries.", "Pro", ["http_replay", "access_probe"]),
  wstgModule("web-authorization", "Access control (WSTG-ATHZ) — vertical/horizontal, forced browsing.", "Pro", ["http_replay", "access_probe"]),
  wstgModule("idor", "IDOR / BOLA — object references across identities.", "Pro", ["http_replay", "access_probe"], ["idor-matrix"]),
  wstgModule("mass-assignment", "Mass assignment / over-posting — unexpected writable fields.", "Pro", ["http_replay"]),
  wstgModule("injection", "SQLi, XSS (reflected/stored/DOM), SSTI, OS-command injection.", "Pro", ["http_replay", "injection_test", "browser"], ["injection-fuzzing"]),
  wstgModule("web-input-validation", "Input validation (WSTG-INPV) — encoding, canonicalization, type confusion.", "Free", ["http_replay", "injection_test"]),
  wstgModule("ssrf", "Server-side request forgery — internal/metadata reachability, OOB.", "Pro", ["http_replay"], ["ssrf-oob"]),
  wstgModule("file-attacks", "File upload, path traversal, LFI/RFI, archive extraction.", "Pro", ["http_replay", "browser"]),
  wstgModule("business-logic", "Business logic flaws, race conditions, workflow bypass.", "Pro", ["http_replay", "browser"]),
  wstgModule("misconfig", "Security misconfiguration — headers, CORS, verbose errors, exposed admin.", "Free", ["http_replay"]),
  wstgModule("llm", "LLM / AI app testing — prompt injection, jailbreak, data exfiltration.", "Pro", ["http_replay", "browser"]),
];

export const baseAgents: Agent[] = [...coreAgents, ...wstgModules];

// A few detailed prompts; the rest use a solid role-based default.
const prompts: Record<string, string> = {
  idor: `Hunt IDOR / BOLA across identities.
1. Build an identity matrix from captured credentials/roles (anon, low-priv, admin, cross-tenant).
2. For every object-referencing endpoint, replay each request under every identity and diff responses.
3. Confirm with two accounts — the response MUST contain the OTHER principal's data; never infer from status codes.
Report the exact requests, identities, and the evidence diff.`,
  injection: `Probe inputs for injection and confirm by replay.
Classes: SQLi (error/boolean/time), XSS (reflected/stored/DOM), SSTI, OS-command.
- Use canary tokens for out-of-band detection. Minimise payloads; NEVER run destructive/DoS payloads.
A finding requires reproducible evidence — the exact request, payload and response.`,
  "web-authorization": `Access-control testing (WSTG-ATHZ).
- Map the role/permission matrix; test vertical and horizontal escalation and forced browsing.
- Replay privileged actions under lower-privileged identities and confirm the effect.
Report the broken boundary with the request, identity and evidence.`,
  triage: `Independently VERIFY each draft finding by replaying its HTTP evidence — never trust the reporting agent's narrative.
For cross-tenant / IDOR claims the response MUST contain the OTHER principal's data.
Score severity (CVSS), deduplicate, link duplicates, REJECT anything unproven.`,
};

const fill = (a: Agent): Required<Pick<Agent, "model" | "instructions" | "concurrency" | "enabled" | "tools" | "skills">> & Agent => ({
  ...a,
  model: a.model ?? "claude-opus-4-8",
  instructions:
    a.instructions ??
    prompts[a.name] ??
    `You are the ${a.name} agent.\n\n${a.role}\n\nOperate strictly within the engagement scope. Confirm every finding with reproducible evidence (request/response) before reporting; never run destructive or DoS payloads.`,
  concurrency: a.concurrency ?? 2,
  enabled: a.enabled ?? true,
  tools: a.tools ?? [],
  skills: a.skills ?? [],
});

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <div className="text-center">
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  );
}

function AgentCard({ a, onOpen }: { a: Agent; onOpen: () => void }) {
  const Icon = typeIcon[a.type];
  const enabled = a.enabled ?? true;
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn("flex flex-col gap-3 rounded-xl border bg-card p-4 text-left transition-colors hover:border-foreground/25", !enabled && "opacity-60")}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted/40">
            <Icon className="size-4 text-muted-foreground" />
          </div>
          <div className="min-w-0">
            <div className="truncate font-mono text-sm font-medium">{a.name}</div>
            <div className="truncate text-xs text-muted-foreground">{a.parent ? `module · ${a.parent}` : `${a.type} · ${a.runner}`}</div>
          </div>
        </div>
        <Badge className={cn("shrink-0", tierTint[a.tier])}>{a.tier}</Badge>
      </div>
      <p className="min-h-[40px] text-sm text-muted-foreground">{a.role}</p>
      <div className="mt-auto flex flex-wrap items-center gap-1.5">
        {a.dispatch.includes("chat") && <Badge variant="secondary" className="gap-1 font-normal"><MessageSquare className="size-3" /> Chat</Badge>}
        {a.dispatch.includes("workflow") && <Badge variant="secondary" className="gap-1 font-normal"><WorkflowIcon className="size-3" /> Workflow</Badge>}
        <Badge variant="outline" className="gap-1 font-normal"><Wrench className="size-3" />{(a.tools ?? []).length} tools</Badge>
        {a.subs ? <Badge variant="outline" className="font-normal">{a.subs} modules</Badge> : null}
        {!enabled && <Badge variant="outline" className="font-normal text-muted-foreground">disabled</Badge>}
      </div>
    </button>
  );
}

export function CyberStrikeAgents() {
  const [list, setList] = React.useState<Agent[]>(baseAgents);
  const [q, setQ] = React.useState("");
  const [type, setType] = React.useState("all");
  const [disp, setDisp] = React.useState("all");
  const [draft, setDraft] = React.useState<ReturnType<typeof fill> | null>(null);

  const types = Array.from(new Set(baseAgents.map((a) => a.type)));
  const rows = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    return list.filter((a) => {
      if (type !== "all" && a.type !== type) return false;
      if (disp !== "all" && !a.dispatch.includes(disp as Dispatch)) return false;
      if (needle && ![a.name, a.role, a.type, a.runner].join(" ").toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [list, q, type, disp]);

  const core = rows.filter((a) => a.group === "core");
  const modules = rows.filter((a) => a.group === "wstg");

  function save() {
    if (!draft) return;
    setList((l) => l.map((a) => (a.name === draft.name ? { ...draft } : a)));
    setDraft(null);
  }
  const toggleDispatch = (d: Dispatch, on: boolean) =>
    setDraft((p) => (p ? { ...p, dispatch: on ? Array.from(new Set([...p.dispatch, d])) : p.dispatch.filter((x) => x !== d) } : p));
  const toggleTool = (t: string, on: boolean) =>
    setDraft((p) => (p ? { ...p, tools: on ? Array.from(new Set([...(p.tools ?? []), t])) : (p.tools ?? []).filter((x) => x !== t) } : p));
  const toggleSkill = (s: string) =>
    setDraft((p) => (p ? { ...p, skills: (p.skills ?? []).includes(s) ? (p.skills ?? []).filter((x) => x !== s) : [...(p.skills ?? []), s] } : p));

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Bot className="size-3.5" /> Platform · agent catalog
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">Agents</h1>
      </div>

      {/* Orchestrator hero */}
      <div className="flex flex-col gap-3 rounded-xl border bg-card p-5 sm:flex-row sm:items-center">
        <div className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-foreground text-background">
          <Shield className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono font-semibold">cyberstrike</span>
            <Badge variant="outline" className="gap-1 border-emerald-500/30 text-emerald-500">main agent</Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            The primary orchestrator. Plans the engagement from your chat and dispatches the agents below — core agents
            directly, and the WSTG web modules through <span className="font-mono">wstg-agent</span>, selected per
            methodology phase. Click any agent to tune its model, tools, skills and prompt.
          </p>
        </div>
        <div className="flex shrink-0 gap-5 text-sm">
          <Stat value={coreAgents.length} label="core" />
          <Stat value={wstgModules.length} label="WSTG modules" />
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search agents…" className="h-9 w-full rounded-lg pl-9 sm:w-[240px]" />
        </div>
        <Select value={type} onValueChange={setType}>
          <SelectTrigger className="h-9 w-[150px] rounded-lg"><SelectValue placeholder="Type" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            {types.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={disp} onValueChange={setDisp}>
          <SelectTrigger className="h-9 w-[160px] rounded-lg"><SelectValue placeholder="Dispatch" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any dispatch</SelectItem>
            <SelectItem value="chat">Chat-dispatchable</SelectItem>
            <SelectItem value="workflow">Workflow-bound</SelectItem>
          </SelectContent>
        </Select>
        <span className="text-xs tabular-nums text-muted-foreground">{rows.length} agents</span>
      </div>

      {/* Core agents */}
      {core.length > 0 && (
        <div className="flex flex-col gap-3">
          <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Core agents</div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {core.map((a) => <AgentCard key={a.name} a={a} onOpen={() => setDraft(fill(a))} />)}
          </div>
        </div>
      )}

      {/* WSTG modules */}
      {modules.length > 0 && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            WSTG web modules
            <span className="font-mono normal-case text-[11px] lowercase">· sub-agents of wstg-agent · src/agent/prompt/vuln</span>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {modules.map((a) => <AgentCard key={a.name} a={a} onOpen={() => setDraft(fill(a))} />)}
          </div>
        </div>
      )}

      {/* Config editor */}
      <Sheet open={!!draft} onOpenChange={(o) => !o && setDraft(null)}>
        <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          {draft && (
            <>
              <SheetHeader className="border-b p-5">
                <SheetTitle className="flex items-center gap-2 font-mono">
                  {React.createElement(typeIcon[draft.type], { className: "size-4 text-muted-foreground" })}
                  {draft.name}
                </SheetTitle>
                <SheetDescription>
                  {draft.parent ? `WSTG module · sub-agent of ${draft.parent}` : `${draft.type} · ${draft.runner}`} · {draft.tier}
                </SheetDescription>
              </SheetHeader>

              <div className="flex-1 space-y-5 overflow-y-auto p-5">
                <div className="flex items-center justify-between">
                  <div>
                    <Label>Enabled</Label>
                    <p className="text-xs text-muted-foreground">Disabled agents are never dispatched.</p>
                  </div>
                  <Switch checked={draft.enabled} onCheckedChange={(v) => setDraft({ ...draft, enabled: v })} />
                </div>
                <Separator />
                <div className="grid gap-1.5">
                  <Label>Model</Label>
                  <Select value={draft.model} onValueChange={(v) => setDraft({ ...draft, model: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{MODELS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="grid gap-1.5">
                  <Label>Runner</Label>
                  <Select value={draft.runner} onValueChange={(v) => setDraft({ ...draft, runner: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{RUNNERS.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="grid gap-2">
                  <Label>Dispatch</Label>
                  <div className="flex items-center justify-between rounded-lg border px-3 py-2">
                    <span className="flex items-center gap-2 text-sm"><MessageSquare className="size-4 text-muted-foreground" /> Chat-dispatchable</span>
                    <Switch checked={draft.dispatch.includes("chat")} onCheckedChange={(v) => toggleDispatch("chat", v)} />
                  </div>
                  <div className="flex items-center justify-between rounded-lg border px-3 py-2">
                    <span className="flex items-center gap-2 text-sm"><WorkflowIcon className="size-4 text-muted-foreground" /> Workflow-bound</span>
                    <Switch checked={draft.dispatch.includes("workflow")} onCheckedChange={(v) => toggleDispatch("workflow", v)} />
                  </div>
                </div>

                <div className="grid gap-2">
                  <div className="flex items-center justify-between"><Label>Tools (access)</Label><span className="text-xs text-muted-foreground">{(draft.tools ?? []).length} granted</span></div>
                  <p className="text-xs text-muted-foreground">Engine + MCP tools — runtime config, no rebuild.</p>
                  <div className="grid gap-1.5">
                    {Object.entries(TOOLS).map(([k, labelText]) => (
                      <div key={k} className="flex items-center justify-between rounded-lg border px-3 py-1.5">
                        <span className="flex items-center gap-2 text-sm"><Wrench className="size-3.5 text-muted-foreground" />{labelText} <span className="font-mono text-[11px] text-muted-foreground">{k}</span></span>
                        <Switch checked={(draft.tools ?? []).includes(k)} onCheckedChange={(v) => toggleTool(k, v)} />
                      </div>
                    ))}
                  </div>
                </div>

                <div className="grid gap-2">
                  <div className="flex items-center justify-between"><Label>Skills</Label><span className="text-xs text-muted-foreground">{(draft.skills ?? []).length} enabled</span></div>
                  <p className="text-xs text-muted-foreground">Playbooks loaded at runtime from the skill corpus. Toggle freely — no rebuild.</p>
                  <div className="flex flex-wrap gap-1.5">
                    {SKILLS.map((s) => {
                      const on = (draft.skills ?? []).includes(s);
                      return (
                        <button key={s} type="button" onClick={() => toggleSkill(s)} className={cn("rounded-md border px-2 py-1 font-mono text-xs transition-colors", on ? "border-primary/40 bg-primary/10 text-foreground" : "text-muted-foreground hover:text-foreground")}>
                          {s}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid gap-1.5">
                  <Label htmlFor="conc">Max concurrency</Label>
                  <Input id="conc" type="number" min={1} max={16} value={draft.concurrency} onChange={(e) => setDraft({ ...draft, concurrency: Math.max(1, Math.min(16, Number(e.target.value) || 1)) })} className="w-28" />
                </div>

                <div className="grid gap-1.5">
                  <Label htmlFor="desc">Discovery description</Label>
                  <p className="text-xs text-muted-foreground">What the orchestrator sees — found via the registry, never by hardcoded name.</p>
                  <Textarea id="desc" value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value })} className="min-h-[64px] text-sm" />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="inst">System prompt</Label>
                  <Textarea id="inst" value={draft.instructions} onChange={(e) => setDraft({ ...draft, instructions: e.target.value })} className="min-h-[140px] text-sm" />
                </div>

                <div className="flex items-start gap-2 rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground">
                  <Info className="mt-0.5 size-3.5 shrink-0" />
                  Model, prompt, dispatch, tools and skills are runtime config — saved without a rebuild and applied on
                  the next dispatch. Agents are discovered via the registry, so editing or disabling one never breaks
                  the others.
                </div>
              </div>

              <SheetFooter className="flex-row justify-end gap-2 border-t p-4">
                <Button variant="outline" onClick={() => setDraft(null)}>Cancel</Button>
                <Button onClick={save}>Save config</Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
