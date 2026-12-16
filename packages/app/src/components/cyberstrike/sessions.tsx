"use client";

import {
  ArrowUp,
  Bug,
  CheckCircle2,
  ChevronDown,
  CircleDot,
  Cpu,
  FolderKanban,
  Globe,
  Loader2,
  Network,
  PanelLeft,
  Paperclip,
  Plus,
  Shield,
  Sparkles,
  Target,
  Terminal,
  Wrench,
} from "lucide-react";
import * as React from "react";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";

import { cn } from "@/lib/utils";

import { useWorkspace } from "@/components/cyberstrike/workspace";
import { AddTargetDialog } from "@/components/cyberstrike/add-target";
import { Markdown } from "@/components/cyberstrike/markdown";
import { SessionDialogs, type SessionDialogKind } from "@/components/cyberstrike/session-dialogs";
import { Logo } from "@/components/logo";
import { commandsFor } from "@cyberstrike-io/sdk/v2/commands";
import { useRouter } from "next/navigation";
import { type SessState, statusBadge, statusDot } from "@/components/cyberstrike/sessions-data";

const API = process.env.NEXT_PUBLIC_CS_API ?? "";
type SrvSession = { id: string; title?: string; projectID: string; parentID?: string | null };

// ─── AI Elements-style primitives ─────────────────────────────────────────────

function Reasoning({ duration, children }: { duration?: string; children: React.ReactNode }) {
  return (
    <Collapsible className="rounded-lg border bg-muted/30">
      <CollapsibleTrigger className="group flex w-full items-center gap-2 px-3 py-2 text-sm text-muted-foreground">
        <Sparkles className="size-3.5" />
        <span>{duration ? `Reasoned for ${duration}` : "Reasoning"}</span>
        <ChevronDown className="ml-auto size-4 transition-transform group-data-[state=open]:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className="px-3 pb-3 text-sm leading-relaxed text-muted-foreground">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}

function Tool({
  runner,
  name,
  status,
  summary,
  children,
}: {
  runner: string;
  name: string;
  status: "done" | "running" | "error";
  summary: string;
  children?: React.ReactNode;
}) {
  return (
    <Collapsible defaultOpen={status === "running"} className="rounded-lg border">
      <CollapsibleTrigger className="group flex w-full items-center gap-2.5 px-3 py-2 text-sm">
        <Wrench className="size-4 text-muted-foreground" />
        <span className="font-mono text-xs">
          <span className="text-muted-foreground">{runner}</span>
          <span className="text-muted-foreground/50"> · </span>
          <span className="font-medium">{name}</span>
        </span>
        {status === "running" ? (
          <Badge variant="secondary" className="gap-1 text-[10px]">
            <Loader2 className="size-3 animate-spin" /> running
          </Badge>
        ) : status === "error" ? (
          <Badge className="gap-1 border-transparent bg-rose-500/15 text-[10px] text-rose-500">error</Badge>
        ) : (
          <Badge variant="secondary" className="gap-1 text-[10px]">
            <CheckCircle2 className="size-3 text-emerald-500" /> done
          </Badge>
        )}
        <span className="ml-auto truncate text-xs text-muted-foreground">{summary}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
      </CollapsibleTrigger>
      {children && (
        <CollapsibleContent className="border-t bg-muted/20 px-3 py-2.5">
          <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-xs leading-relaxed text-muted-foreground">
            {children}
          </pre>
        </CollapsibleContent>
      )}
    </Collapsible>
  );
}

function UserMessage({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[80%] rounded-2xl rounded-br-sm bg-primary px-4 py-2.5 text-sm text-primary-foreground">
        {children}
      </div>
    </div>
  );
}

function Assistant({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <Avatar className="size-7 shrink-0 border">
        <AvatarFallback className="bg-background">
          <Logo width={16} height={16} />
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1 space-y-2.5">{children}</div>
    </div>
  );
}

// ─── Session metadata (project → session → vulnerability) ─────────────────────

type Sess = { id: string; title: string; target: string; status: SessState; thread: boolean };

const toolState: Record<string, React.ReactNode> = {
  done: <CheckCircle2 className="size-3.5 text-emerald-500" />,
  running: <Loader2 className="size-3.5 animate-spin text-sky-500" />,
  error: <CircleDot className="size-3.5 text-rose-500" />,
  queued: <CircleDot className="size-3.5 text-muted-foreground" />,
};

const fmtNum = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}K` : String(n));

// ─── Live conversation (real backend chat) ────────────────────────────────────
//
// The session thread is driven entirely by the backend: existing messages come from
// GET /session/:id/message, and live updates stream over the global SSE event bus
// (GET /event). A prompt is sent with POST /session/:id/prompt_async; the user and
// assistant messages then arrive back over the stream, so there is no optimistic
// echo to reconcile. Events are reduced into a flat message→parts model.

type Part = { id: string; type: string; text?: string; [k: string]: unknown };
type Tokens = { input?: number; output?: number; reasoning?: number };
type Msg = { id: string; role: string; parts: Part[]; time?: number; tokens?: Tokens; cost?: number };
type Telemetry = { tokens: number; cost: number; toolCalls: number; live: { name: string; state: string }[] };
const emptyTelemetry: Telemetry = { tokens: 0, cost: 0, toolCalls: 0, live: [] };

function toMsg(row: {
  info: { id: string; role: string; time?: { created?: number }; tokens?: Tokens; cost?: number };
  parts: Part[];
}): Msg {
  return {
    id: row.info.id,
    role: row.info.role,
    parts: row.parts ?? [],
    time: row.info.time?.created,
    tokens: row.info.tokens,
    cost: row.info.cost,
  };
}

function upsertPart(prev: Msg[], part: Part & { messageID: string }): Msg[] {
  const msgs = prev.some((m) => m.id === part.messageID)
    ? prev
    : [...prev, { id: part.messageID, role: "assistant", parts: [] }];
  return msgs.map((m) => {
    if (m.id !== part.messageID) return m;
    const pi = m.parts.findIndex((x) => x.id === part.id);
    const parts = pi === -1 ? [...m.parts, part] : m.parts.map((x, ix) => (ix === pi ? { ...x, ...part } : x));
    return { ...m, parts };
  });
}

function applyDelta(prev: Msg[], d: { messageID: string; partID: string; field?: string; delta: string }): Msg[] {
  const msgs = prev.some((m) => m.id === d.messageID)
    ? prev
    : [...prev, { id: d.messageID, role: "assistant", parts: [] }];
  const field = d.field || "text";
  return msgs.map((m) => {
    if (m.id !== d.messageID) return m;
    const parts = m.parts.some((x) => x.id === d.partID)
      ? m.parts
      : [...m.parts, { id: d.partID, type: "text" }];
    return {
      ...m,
      parts: parts.map((x) => {
        if (x.id !== d.partID) return x;
        const prevVal = typeof x[field] === "string" ? (x[field] as string) : "";
        return { ...x, [field]: prevVal + d.delta };
      }),
    };
  });
}

function renderPart(p: Part, opts: { hideThinking?: boolean }) {
  if (p.type === "text") {
    if (!p.text) return null;
    return <Markdown key={p.id}>{p.text}</Markdown>;
  }
  if (p.type === "reasoning") {
    if (opts.hideThinking || !p.text) return null;
    return <Reasoning key={p.id}>{p.text}</Reasoning>;
  }
  if (p.type === "tool") {
    const state = p.state as { status?: string; title?: string; output?: string } | undefined;
    const status = state?.status === "running" || state?.status === "pending" ? "running" : state?.status === "error" ? "error" : "done";
    const out = typeof state?.output === "string" ? state.output : undefined;
    return (
      <Tool
        key={p.id}
        runner="agent"
        name={typeof p.tool === "string" ? p.tool : "tool"}
        status={status}
        summary={state?.title ?? state?.status ?? ""}
      >
        {out}
      </Tool>
    );
  }
  return null;
}

function Timestamp({ time, align }: { time?: number; align?: "right" }) {
  if (!time) return null;
  return (
    <div className={cn("mt-0.5 text-[10px] text-muted-foreground", align === "right" && "text-right")}>
      {new Date(time).toLocaleString()}
    </div>
  );
}

function renderMessage(m: Msg, opts: { hideThinking?: boolean; showTimestamps?: boolean }) {
  if (m.role === "user") {
    const text = m.parts.filter((p) => p.type === "text").map((p) => p.text ?? "").join("");
    return (
      <div key={m.id}>
        <UserMessage>{text}</UserMessage>
        {opts.showTimestamps && <Timestamp time={m.time} align="right" />}
      </div>
    );
  }
  const parts = m.parts.map((p) => renderPart(p, opts)).filter(Boolean);
  return (
    <div key={m.id}>
      <Assistant>{parts.length ? parts : <span className="text-sm text-muted-foreground">…</span>}</Assistant>
      {opts.showTimestamps && <Timestamp time={m.time} />}
    </div>
  );
}

function Conversation({
  sessionID,
  inScope,
  projectName,
  onTelemetry,
}: {
  sessionID: string;
  inScope: number;
  projectName: string;
  onTelemetry?: (t: Telemetry) => void;
}) {
  const [messages, setMessages] = React.useState<Msg[]>([]);
  const [sending, setSending] = React.useState(false);
  const [model, setModel] = React.useState<{ providerID: string; modelID: string } | null>(null);
  // Enabled-state for queue/hackbrowser commands — updated from the SSE bus, which only
  // emits on change, so the defaults are the common initial reality (not paused, no run).
  const [queuePaused, setQueuePaused] = React.useState(false);
  const [hbPhase, setHbPhase] = React.useState<string | undefined>(undefined);
  const bottom = React.useRef<HTMLDivElement>(null);

  // Resolve a usable model. The server's per-instance default can be empty (a prompt
  // then fails with "no providers found"), so pick the first connected provider's
  // default model and send it explicitly with every prompt.
  React.useEffect(() => {
    fetch(`${API}/provider`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { default?: Record<string, string>; connected?: string[] } | null) => {
        const pid = d?.connected?.[0];
        const mid = pid ? d?.default?.[pid] : undefined;
        if (pid && mid) setModel({ providerID: pid, modelID: mid });
      })
      .catch(() => {});
  }, []);

  // Seed the thread from the session's stored messages.
  React.useEffect(() => {
    let live = true;
    fetch(`${API}/session/${sessionID}/message?limit=1000`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: { info: { id: string; role: string }; parts: Part[] }[]) => {
        if (live) setMessages((rows ?? []).map(toMsg));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [sessionID]);

  // Reduce the live SSE bus into the message model. The bus is global to the server
  // process, so each event is filtered to this session before it is applied.
  React.useEffect(() => {
    const es = new EventSource(`${API}/event`, { withCredentials: true });
    es.onmessage = (e) => {
      let ev: { type: string; properties: Record<string, unknown> };
      try {
        ev = JSON.parse(e.data);
      } catch {
        return;
      }
      const p = ev.properties ?? {};
      const info = p.info as
        | { id: string; role: string; sessionID: string; time?: { created?: number }; tokens?: Tokens; cost?: number }
        | undefined;
      const part = p.part as (Part & { sessionID: string; messageID: string }) | undefined;
      if (ev.type === "message.updated" && info?.sessionID === sessionID) {
        setMessages((prev) =>
          prev.some((m) => m.id === info.id)
            ? prev.map((m) =>
                m.id === info.id
                  ? { ...m, role: info.role ?? m.role, time: info.time?.created ?? m.time, tokens: info.tokens ?? m.tokens, cost: info.cost ?? m.cost }
                  : m,
              )
            : [...prev, { id: info.id, role: info.role, parts: [], time: info.time?.created, tokens: info.tokens, cost: info.cost }],
        );
      } else if (ev.type === "message.part.updated" && part?.sessionID === sessionID) {
        setMessages((prev) => upsertPart(prev, part));
      } else if (ev.type === "message.part.delta" && p.sessionID === sessionID) {
        setMessages((prev) => applyDelta(prev, p as { messageID: string; partID: string; field?: string; delta: string }));
      } else if (ev.type === "message.part.removed" && p.sessionID === sessionID) {
        const d = p as { messageID: string; partID: string };
        setMessages((prev) =>
          prev.map((m) => (m.id === d.messageID ? { ...m, parts: m.parts.filter((x) => x.id !== d.partID) } : m)),
        );
      } else if (ev.type === "message.removed" && p.sessionID === sessionID) {
        const d = p as { messageID: string };
        setMessages((prev) => prev.filter((m) => m.id !== d.messageID));
      } else if (ev.type === "session.queue.status" && p.sessionID === sessionID) {
        setQueuePaused(!!(p.status as { paused?: boolean } | undefined)?.paused);
      } else if (ev.type === "session.hackbrowser.status" && p.sessionID === sessionID) {
        setHbPhase((p.status as { phase?: string } | undefined)?.phase);
      }
    };
    return () => es.close();
  }, [sessionID]);

  // The assistant turn is pending while the newest message is still the user's.
  const awaiting = messages.length > 0 && messages[messages.length - 1].role === "user";

  // Real run telemetry, derived from the actual message stream — token/cost totals from assistant
  // message info, and the live tool list from the real tool parts. No fabricated numbers.
  const telemetry = React.useMemo(() => {
    let tokens = 0;
    let cost = 0;
    const tools: { name: string; state: string }[] = [];
    for (const m of messages) {
      if (m.tokens) tokens += (m.tokens.input ?? 0) + (m.tokens.output ?? 0) + (m.tokens.reasoning ?? 0);
      if (typeof m.cost === "number") cost += m.cost;
      for (const p of m.parts) {
        if (p.type !== "tool") continue;
        const st = (p.state as { status?: string } | undefined)?.status;
        const state = st === "running" || st === "pending" ? "running" : st === "error" ? "error" : "done";
        tools.push({ name: typeof p.tool === "string" ? p.tool : "tool", state });
      }
    }
    // Keep the latest state per tool name, most recent first.
    const latest = new Map<string, string>();
    for (const t of tools) latest.set(t.name, t.state);
    const live = Array.from(latest, ([name, state]) => ({ name, state })).reverse();
    return { tokens, cost, toolCalls: tools.length, live };
  }, [messages]);

  React.useEffect(() => {
    onTelemetry?.(telemetry);
  }, [telemetry, onTelemetry]);

  React.useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, awaiting]);

  function send(text: string) {
    setSending(true);
    fetch(`${API}/session/${sessionID}/prompt_async`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...(model ? { model } : {}), parts: [{ type: "text", text }] }),
    })
      .then((r) => {
        if (!r.ok && r.status !== 204) return Promise.reject(new Error(`HTTP ${r.status}`));
      })
      .catch(() => toast.error("Couldn't send the message", { description: "Is a model configured in Settings?" }))
      .finally(() => setSending(false));
  }

  // Server-registered agent commands (/init, /review, custom .md, mcp) from GET /command.
  const [cmds, setCmds] = React.useState<{ name: string; description?: string }[]>([]);
  React.useEffect(() => {
    fetch(`${API}/command`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : []))
      .then((d: { name: string; description?: string }[]) =>
        setCmds(Array.isArray(d) ? d.map((c) => ({ name: c.name, description: c.description })) : []),
      )
      .catch(() => {});
  }, []);

  const router = useRouter();
  const [hideThinking, setHideThinking] = React.useState(false);
  const [showTimestamps, setShowTimestamps] = React.useState(false);
  const [helpOpen, setHelpOpen] = React.useState(false);
  const [openDialog, setOpenDialog] = React.useState<SessionDialogKind | null>(null);
  // /report stages (does not auto-send) the generate instruction into the composer, as the
  // TUI does via prompt.set — the user reviews and sends. Bumped nonce re-seeds the text.
  const [seed, setSeed] = React.useState<{ text: string; n: number } | null>(null);

  // The full slash list, wired 1:1 with the TUI palette: server agent commands run via
  // POST /session/:id/command; the catalog's UI commands open this surface's dialogs
  // (the web counterparts of the TUI dialog-*.tsx), run direct session calls, or toggle
  // view state — same behaviour the TUI gives each. The catalog (sdk/v2/commands) stays
  // the single source for the set/names/aliases.
  const slash = React.useMemo<Slash[]>(() => {
    const post = (path: string, ok: string, body?: unknown) => () => {
      setSending(true);
      fetch(`${API}/session/${sessionID}${path}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
        .then((r) => (r.ok ? null : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then(() => toast.success(ok))
        .catch(() => toast.error("Command failed"))
        .finally(() => setSending(false));
    };
    const dlg = (k: SessionDialogKind) => () => setOpenDialog(k);
    const actions: Record<string, (args: string) => void> = {
      "session.new": () => window.dispatchEvent(new Event("cs:new-session")),
      "session.list": () => window.dispatchEvent(new Event("cs:show-sessions")),
      "session.compact": () =>
        model
          ? post("/summarize", "Summarizing session…", { providerID: model.providerID, modelID: model.modelID })()
          : toast.error("Connect a provider to summarize"),
      "session.queue.pause": post("/queue/pause", "Ingest queue paused"),
      "session.queue.resume": post("/queue/resume", "Ingest queue resumed"),
      "session.hackbrowser.launch": dlg("hackbrowser"),
      "session.hackbrowser.stop": post("/hackbrowser/stop", "Hackbrowser cancellation requested"),
      "session.report": dlg("report"),
      "session.vulnerabilities": dlg("vulnerabilities"),
      "session.poster": dlg("vulnerabilities"),
      "session.web": dlg("web"),
      "session.methodology": dlg("methodology"),
      "session.stats": dlg("stats"),
      "session.skills": () => router.push("/cs/skills"),
      "mcp.toggle": dlg("mcp"),
      "session.bolt.select": dlg("bolt"),
      "view.status": dlg("status"),
      "view.help": () => setHelpOpen(true),
      "view.thinking": () => setHideThinking((v) => !v),
      "view.timestamps": () => setShowTimestamps((v) => !v),
    };
    // Enabled-state gating, mirroring the TUI: qpause only when not paused, qresume only
    // when paused, hackbrowser-stop only during an active run (starting|crawling).
    const enabledFor = (id: string): boolean => {
      if (id === "session.queue.pause") return !queuePaused;
      if (id === "session.queue.resume") return queuePaused;
      if (id === "session.hackbrowser.stop") return hbPhase === "starting" || hbPhase === "crawling";
      return Boolean(actions[id]);
    };
    const runServer = (name: string, args: string) => {
      setSending(true);
      fetch(`${API}/session/${sessionID}/command`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: name, arguments: args, ...(model ? { model: `${model.providerID}/${model.modelID}` } : {}) }),
      })
        .then((r) => {
          if (!r.ok) return Promise.reject(new Error(`HTTP ${r.status}`));
        })
        .catch(() => toast.error("Couldn't run the command", { description: `/${name}` }))
        .finally(() => setSending(false));
    };
    const server: Slash[] = cmds.map((c) => ({
      name: c.name,
      aliases: [],
      hint: c.description ?? "command",
      enabled: true,
      run: (args: string) => runServer(c.name, args),
    }));
    const names = new Set(server.map((s) => s.name));
    const ui: Slash[] = WEB_SLASH.filter((c) => !names.has(c.slash!.name)).map((c) => ({
      name: c.slash!.name,
      aliases: c.slash!.aliases ?? [],
      hint: c.category ?? "",
      enabled: enabledFor(c.id),
      run: (args: string) => actions[c.id]?.(args),
    }));
    return [...server, ...ui];
  }, [cmds, model, sessionID, router, queuePaused, hbPhase]);

  if (messages.length === 0) {
    return (
      <>
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-4 py-6 text-center">
          <div className="flex size-11 items-center justify-center rounded-full bg-muted">
            <Shield className="size-5 text-muted-foreground" />
          </div>
          <div className="space-y-1">
            <p className="font-medium">New engagement</p>
            <p className="max-w-md text-sm text-muted-foreground">
              Agent scoped to {inScope} in-scope target{inScope === 1 ? "" : "s"} in {projectName}. Describe the
              engagement below to begin.
            </p>
          </div>
        </div>
        <Composer inScope={inScope} sending={sending} model={model?.modelID} slash={slash} onSend={send} seed={seed} />
        <CommandHelpDialog open={helpOpen} onOpenChange={setHelpOpen} slash={slash} />
        <SessionDialogs
          sessionID={sessionID}
          model={model ?? undefined}
          open={openDialog}
          onClose={() => setOpenDialog(null)}
          onReport={() => setSeed({ text: REPORT_PROMPT, n: Date.now() })}
        />
      </>
    );
  }

  return (
    <>
      <div className="flex-1 overflow-y-auto px-4 py-6 md:px-8">
        <div className="mx-auto w-full max-w-3xl space-y-5">
          {messages.map((m) => renderMessage(m, { hideThinking, showTimestamps }))}
          {awaiting && (
            <Assistant>
              <span className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" /> Working…
              </span>
            </Assistant>
          )}
          <div ref={bottom} />
        </div>
      </div>
      <Composer inScope={inScope} sending={sending} model={model?.modelID} slash={slash} onSend={send} seed={seed} />
      <CommandHelpDialog open={helpOpen} onOpenChange={setHelpOpen} slash={slash} />
      <SessionDialogs
        sessionID={sessionID}
        model={model ?? undefined}
        open={openDialog}
        onClose={() => setOpenDialog(null)}
        onReport={() => setSeed({ text: REPORT_PROMPT, n: Date.now() })}
      />
    </>
  );
}

// /report injects the same instruction the TUI's report command does.
const REPORT_PROMPT =
  "Call the generate_report tool. It has already SAVED the full report — with every finding embedded — to .cyberstrike/reports/. Open that saved file and fill ONLY the `<!-- AI: ... -->` placeholders (Executive Summary, Risk Assessment, Remediation Priorities). Do NOT remove, rewrite, or re-order the findings.";

// Every slash command this surface is meant to offer, straight from the shared catalog
// (sdk/v2/commands.ts) — the single source of truth the TUI palette uses. Each command's
// action is wired per-surface in Conversation (buildSlash); server agent commands (/init,
// /review, custom .md, mcp) come from GET /command and run via POST /session/:id/command.
const WEB_SLASH = commandsFor("web").filter((c) => c.slash);

type Slash = { name: string; aliases: string[]; hint: string; enabled: boolean; run: (args: string) => void };

// /help — lists every command the composer offers (names, categories, aliases).
function CommandHelpDialog({ open, onOpenChange, slash }: { open: boolean; onOpenChange: (v: boolean) => void; slash: Slash[] }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[80vh] overflow-hidden">
        <DialogHeader>
          <DialogTitle>Commands</DialogTitle>
          <DialogDescription>
            Type / in the composer to run these. Arguments follow the name, e.g. /hackbrowser https://example.com
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[55vh] overflow-y-auto pr-1">
          <div className="grid gap-0.5">
            {slash.map((c) => (
              <div key={c.name} className="flex items-baseline gap-3 rounded-md px-2 py-1 text-sm">
                <span className="font-mono text-xs">/{c.name}</span>
                {c.hint && <span className="truncate text-xs text-muted-foreground">{c.hint}</span>}
                {c.aliases.length > 0 && (
                  <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
                    {c.aliases.map((a) => `/${a}`).join(" ")}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Composer({
  inScope,
  sending,
  model,
  slash,
  onSend,
  seed,
}: {
  inScope: number;
  sending: boolean;
  model?: string;
  slash: Slash[];
  onSend: (text: string) => void;
  seed?: { text: string; n: number } | null;
}) {
  const [text, setText] = React.useState("");
  const [active, setActive] = React.useState(0);
  const [dismissed, setDismissed] = React.useState(false);

  // Stage seeded text (e.g. /report) into the input for the user to review and send.
  React.useEffect(() => {
    if (seed) setText(seed.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed?.n]);

  // The menu opens while the input is a single "/token" (no space yet).
  const token = /^\/(\S*)$/.exec(text)?.[1]?.toLowerCase() ?? null;
  const matches = token !== null ? slash.filter((c) => c.name.startsWith(token) || c.aliases.some((a) => a.startsWith(token))) : [];
  const open = token !== null && !dismissed && matches.length > 0;
  React.useEffect(() => {
    setActive(0);
  }, [token]);

  function pick(c: Slash) {
    if (!c.enabled) {
      toast.info(`/${c.name} isn't available in this view yet`);
      return;
    }
    setText("");
    c.run("");
  }
  function submit() {
    const value = text.trim();
    if (!value || sending) return;
    // "/name" or "/name args" runs the matching command; anything else is a prompt.
    const parsed = /^\/(\S+)(?:\s+([\s\S]+))?$/.exec(value);
    const hit = parsed && slash.find((c) => c.name === parsed[1] || c.aliases.includes(parsed[1]));
    if (hit && !hit.enabled) {
      toast.info(`/${hit.name} isn't available in this view yet`);
      return;
    }
    setText("");
    if (hit) hit.run(parsed![2] ?? "");
    else onSend(value);
  }
  return (
    <div className="px-4 pb-4 md:px-8">
      <div className="relative mx-auto w-full max-w-3xl">
        {open && (
          <div className="absolute bottom-full left-0 mb-2 w-full overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-md">
            <div className="max-h-64 overflow-y-auto p-1">
              {matches.map((c, i) => (
                <button
                  key={c.name}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick(c);
                  }}
                  onMouseEnter={() => setActive(i)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left",
                    i === active && "bg-muted",
                    !c.enabled && "opacity-55",
                  )}
                >
                  <span className="font-mono text-xs">/{c.name}</span>
                  {c.hint && <span className="truncate text-xs text-muted-foreground">{c.hint}</span>}
                  {!c.enabled && (
                    <span className="ml-auto shrink-0 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">soon</span>
                  )}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="rounded-2xl border bg-background shadow-sm">
          <Textarea
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setDismissed(false);
            }}
            onKeyDown={(e) => {
              if (open) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActive((a) => (a + 1) % matches.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActive((a) => (a - 1 + matches.length) % matches.length);
                  return;
                }
                if (e.key === "Enter" || e.key === "Tab") {
                  e.preventDefault();
                  pick(matches[active]);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setDismissed(true);
                  return;
                }
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder="Direct the engagement…  (type / for commands)"
            className="min-h-[52px] resize-none border-0 bg-transparent px-4 py-3 text-sm shadow-none focus-visible:ring-0"
          />
        <div className="flex flex-wrap items-center gap-1.5 px-2 pb-2">
          <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs text-muted-foreground" disabled>
            <Paperclip className="size-3.5" /> Attach
          </Button>
          <Badge variant="outline" className="gap-1 font-normal text-muted-foreground">
            <Target className="size-3" /> scope: {inScope} in-scope
          </Badge>
          <div className="ml-auto flex items-center gap-2">
            {model && (
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <Cpu className="size-3.5" /> {model}
              </span>
            )}
            <Button
              size="icon"
              className="size-8 rounded-lg"
              onClick={submit}
              disabled={sending || !text.trim()}
              aria-label="Send"
            >
              {sending ? <Loader2 className="size-4 animate-spin" /> : <ArrowUp className="size-4" />}
            </Button>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}

// ─── Workspace ────────────────────────────────────────────────────────────────

export function CyberStrikeSessions() {
  const { id: project, name, scope, dir } = useWorkspace();

  // Real engagements in the active project: root sessions (parentID == null) scoped by
  // projectID. Switching project in the switcher reloads this list. Child "Inspect …"
  // sessions (the WSTG sub-runs) live under a root and aren't listed at this level.
  const [base, setBase] = React.useState<Sess[]>([]);
  const [loading, setLoading] = React.useState(true);
  React.useEffect(() => {
    let live = true;
    setLoading(true);
    fetch(`${API}/session?limit=5000`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: SrvSession[]) => {
        if (!live) return;
        const mine = (rows ?? [])
          .filter((s) => s.projectID === project && !s.parentID)
          .map((s) => ({ id: s.id, title: s.title || s.id, target: name(project), status: "done" as SessState, thread: false }));
        setBase(mine);
        setActiveId(mine[0]?.id ?? null);
      })
      .catch(() => { if (live) setBase([]); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [project, name]);

  const [extra, setExtra] = React.useState<Sess[]>([]);
  const list = [...extra, ...base];
  const [activeId, setActiveId] = React.useState<string | null>(null);
  React.useEffect(() => {
    setExtra([]);
  }, [project]);

  // Real run telemetry for the active session, reported up from the live conversation stream.
  const [telemetry, setTelemetry] = React.useState<Telemetry>(emptyTelemetry);
  React.useEffect(() => {
    setTelemetry(emptyTelemetry);
  }, [activeId]);
  const cur = list.find((s) => s.id === activeId) ?? null;

  const targets = scope(project);
  const inScope = targets.filter((t) => t.scope === "in");

  const [addOpen, setAddOpen] = React.useState(false);
  const [newOpen, setNewOpen] = React.useState(false);
  const [newTitle, setNewTitle] = React.useState("");
  const [sessOpen, setSessOpen] = React.useState(true);

  // Create a real engagement on the backend. The server stamps the session's project
  // from the request directory, so the active project's worktree is passed as
  // ?directory=; without it the session would land in the server's last-active project.
  function startSession() {
    const title = newTitle.trim() || "New session";
    setNewTitle("");
    setNewOpen(false);
    const directory = dir(project);
    const query = directory ? `?directory=${encodeURIComponent(directory)}` : "";
    fetch(`${API}/session${query}`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((created: SrvSession) => {
        setExtra((e) => [
          { id: created.id, title: created.title || title, target: inScope[0]?.value ?? name(project), status: "running", thread: false },
          ...e,
        ]);
        setActiveId(created.id);
      })
      .catch(() => toast.error("Couldn't start the session", { description: "Is the backend reachable?" }));
  }

  // Native desktop menu commands (session.new / session.next / session.previous) reach
  // the UI as window events dispatched by DesktopBridge; on the web they never fire.
  const listRef = React.useRef(list);
  listRef.current = list;
  React.useEffect(() => {
    const onNew = () => setNewOpen(true);
    const onShow = () => setSessOpen(true);
    const onCycle = (e: Event) => {
      const items = listRef.current;
      if (items.length === 0) return;
      const direction = (e as CustomEvent<"next" | "previous">).detail;
      setActiveId((current) => {
        const index = Math.max(0, items.findIndex((s) => s.id === current));
        const next =
          direction === "previous"
            ? (index - 1 + items.length) % items.length
            : (index + 1) % items.length;
        return items[next].id;
      });
    };
    window.addEventListener("cs:new-session", onNew);
    window.addEventListener("cs:show-sessions", onShow);
    window.addEventListener("cs:session-cycle", onCycle);
    return () => {
      window.removeEventListener("cs:new-session", onNew);
      window.removeEventListener("cs:show-sessions", onShow);
      window.removeEventListener("cs:session-cycle", onCycle);
    };
  }, []);

  return (
    // Fill the viewport below the app header (69px). A fixed height is required, not
    // flex-1: the admin #content column has no definite height, so flex-1 (basis 0%)
    // would ignore the height and grow to content, overflowing the window and pushing
    // the composer off-screen. With a fixed height each panel scrolls internally.
    <div className="flex h-[calc(100svh-69px)] min-h-0 overflow-hidden">
      {/* LEFT: sessions + scope (project workspace) — collapsible like the app sidebar */}
      <aside className={cn("hidden w-72 shrink-0 flex-col border-r lg:flex", !sessOpen && "lg:hidden")}>
        <div className="flex items-center gap-2 border-b px-3 py-2.5">
          <FolderKanban className="size-4 text-muted-foreground" />
          <span className="truncate text-sm font-medium">{name(project)}</span>
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-3">
          {/* Sessions */}
          <div className="flex items-center justify-between px-3 pb-1 pt-3">
            <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Sessions</span>
            <Button variant="ghost" size="icon" className="size-6" onClick={() => setNewOpen(true)} aria-label="New session">
              <Plus className="size-4" />
            </Button>
          </div>
          {loading && list.length === 0 ? (
            <p className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" /> Loading engagements…
            </p>
          ) : list.length === 0 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">No sessions yet — start one below.</p>
          ) : (
            <div className="flex flex-col gap-0.5 px-2">
              {list.map((s) => (
                <button
                  key={s.id}
                  onClick={() => setActiveId(s.id)}
                  title={`${s.id} · ${s.target}`}
                  className={cn(
                    "flex items-center gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-muted/60",
                    s.id === activeId && "bg-muted",
                  )}
                >
                  <CircleDot className={cn("size-2.5 shrink-0", statusDot[s.status])} />
                  <span className="min-w-0 flex-1 truncate">{s.title}</span>
                </button>
              ))}
            </div>
          )}

          {/* Scope */}
          <div className="mt-2 flex items-center justify-between border-t px-3 pb-1 pt-3">
            <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Scope · {inScope.length} in
            </span>
            <Button variant="ghost" size="icon" className="size-6" onClick={() => setAddOpen(true)} aria-label="Add target">
              <Plus className="size-4" />
            </Button>
          </div>
          {targets.length === 0 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">
              No targets yet. Add scope so agents know where to work.
            </p>
          ) : (
            <div className="flex flex-col gap-0.5 px-2">
              {targets.map((t) => (
                <div key={t.value} className="flex items-center gap-2 rounded-md px-2 py-1 text-sm">
                  <Target className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className={cn("truncate font-mono text-xs", t.scope === "out" && "text-muted-foreground line-through")}>
                    {t.value}
                  </span>
                  {t.scope === "in" ? (
                    <span className="ml-auto size-1.5 shrink-0 rounded-full bg-emerald-500" />
                  ) : (
                    <span className="ml-auto text-[10px] text-muted-foreground">out</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>

      {/* CENTER: chat */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b px-4 py-2.5">
          <Button
            variant="ghost"
            size="icon"
            className="hidden size-7 lg:flex"
            onClick={() => setSessOpen((o) => !o)}
            aria-label="Toggle sessions panel"
          >
            <PanelLeft className="size-4" />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="gap-1.5 px-2 font-medium" disabled={list.length === 0}>
                {cur ? cur.title : "No session"}
                <ChevronDown className="size-4 text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-72">
              <DropdownMenuLabel className="text-xs text-muted-foreground">
                Sessions in {name(project)}
              </DropdownMenuLabel>
              {list.map((s) => (
                <DropdownMenuItem key={s.id} onClick={() => setActiveId(s.id)} className="gap-2">
                  <CircleDot className={cn("size-3 shrink-0", statusDot[s.status])} />
                  <span className="truncate">{s.title}</span>
                  {s.id === activeId && <CheckCircle2 className="ml-auto size-3.5 shrink-0 text-emerald-500" />}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setNewOpen(true)} className="gap-2 text-muted-foreground">
                <Plus className="size-4" /> New session
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {cur && (
            <Badge variant="outline" className={cn("gap-1", statusBadge[cur.status])}>
              <CircleDot className="size-3" /> {cur.status}
            </Badge>
          )}
        </div>

        {!cur ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
            <div className="flex size-12 items-center justify-center rounded-full bg-muted">
              <Terminal className="size-5 text-muted-foreground" />
            </div>
            <div className="space-y-1">
              <p className="font-medium">No sessions in {name(project)}</p>
              <p className="text-sm text-muted-foreground">
                Start a session to run agents against this project&apos;s scope.
              </p>
            </div>
            <Button size="sm" className="gap-1.5" onClick={() => setNewOpen(true)}>
              <Plus className="size-4" /> New session
            </Button>
          </div>
        ) : (
          <Conversation key={cur.id} sessionID={cur.id} inScope={inScope.length} projectName={name(project)} onTelemetry={setTelemetry} />
        )}
      </div>

      {/* RIGHT: run telemetry (scope now lives in the left panel) */}
      {cur && (
        <aside className="hidden w-72 shrink-0 flex-col gap-5 overflow-y-auto border-l p-4 xl:flex">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Token usage</p>
              <span className="text-xs tabular-nums text-muted-foreground">
                {telemetry.tokens > 0 ? fmtNum(telemetry.tokens) : "—"}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              {telemetry.cost > 0 ? `$${telemetry.cost.toFixed(2)} est. · ` : ""}
              {telemetry.toolCalls} tool call{telemetry.toolCalls === 1 ? "" : "s"}
            </p>
          </div>

          <Separator />

          <div className="space-y-2.5">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Live tools</p>
            {telemetry.live.length === 0 ? (
              <p className="text-xs text-muted-foreground">No tools run yet.</p>
            ) : (
              telemetry.live.map((t) => (
                <div key={t.name} className="flex items-center gap-2 text-sm">
                  {toolState[t.state] ?? toolState.done}
                  <span className="font-mono text-xs">{t.name}</span>
                  <span className="ml-auto text-xs capitalize text-muted-foreground">{t.state}</span>
                </div>
              ))
            )}
          </div>
        </aside>
      )}

      {/* Dialogs */}
      <AddTargetDialog open={addOpen} onOpenChange={setAddOpen} project={project} />
      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New session</DialogTitle>
            <DialogDescription>
              Runs agents in {name(project)} within its {inScope.length} in-scope target
              {inScope.length === 1 ? "" : "s"}.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid gap-1.5">
              <Label htmlFor="sess-title">What should the agent do?</Label>
              <Input
                id="sess-title"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g. Map auth flows and test for IDOR"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === "Enter") startSession();
                }}
              />
            </div>
            {inScope.length === 0 && (
              <p className="text-xs text-muted-foreground">
                No in-scope targets yet — add scope first so the agent knows where to work.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewOpen(false)}>Cancel</Button>
            <Button onClick={startSession}>Start session</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
